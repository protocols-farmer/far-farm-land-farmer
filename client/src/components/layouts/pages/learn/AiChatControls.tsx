// src/components/layouts/pages/learn/AiChatControls.tsx
//
// The AI tutor's controls: a chat's model (from the AIs the member has a key for), the
// "add your key" prompt, a chat's options (rename, the documents it reads, delete), and
// the dialog that picks those documents (at most 5).
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { ChevronDown, ChevronRight, Loader2, MoreVertical, Search } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useDocuments, useShelves } from "@/lib/features/learn/learnQueries";
import { useAiSettings, useDeleteAiChat, useUpdateAiChat } from "@/lib/features/learn/learnAiQueries";
import {
  LEARN_AI_CHAT_TITLE_MAX_LENGTH,
  LEARN_AI_CONTEXT_DOCUMENTS_MAX,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_KIND_LABELS,
  type LearnAiChat,
  type LearnAiProvider,
} from "@/lib/features/learn/learnTypes";
import { aiChatTitleSchema, type AiChatTitleFormValues } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import { LearnInlineError } from "./LearnInlineError";
import { ModelPicker } from "./ModelPicker";

// ---------------------------------------------------------------- a chat's model

const PROVIDERS: LearnAiProvider[] = ["gemini", "claude", "openai"];

/** The model a chat answers with; changing it changes only this chat. */
export function AiModelPicker({
  chat,
  className,
  onError,
}: {
  chat: LearnAiChat;
  className?: string;
  onError?: (message: string | null) => void;
}) {
  const { data } = useAiSettings();
  const settings = data?.data.settings;
  const update = useUpdateAiChat();
  const [localError, setLocalError] = useState<string | null>(null);
  if (!settings) return null;
  const withKeys = PROVIDERS.filter((provider) => settings.providers[provider].hasKey);
  if (withKeys.length === 0) return null;

  // What the chat uses now: its own AI, else the member's default (as the server does).
  const provider = chat.provider ?? settings.provider;
  let value: string | undefined;
  if (provider !== null && settings.providers[provider].hasKey) {
    const info = settings.providers[provider];
    const model =
      chat.provider === provider && chat.model && info.models.some((option) => option.id === chat.model)
        ? chat.model
        : info.model;
    if (model) {
      value = `${provider}:${model}`;
    }
  }

  const pick = async (next: string) => {
    if (next === value) return;
    onError?.(null);
    setLocalError(null);
    const [nextProvider, ...rest] = next.split(":");
    try {
      await update.mutateAsync({ chatId: chat.id, provider: nextProvider as LearnAiProvider, model: rest.join(":") });
    } catch (error) {
      const msg = getErrorMessage(error, "We couldn't switch the model.");
      if (onError) onError(msg);
      else setLocalError(msg);
    }
  };

  const groups = withKeys.map((item) => ({
    key: item,
    label: LEARN_AI_PROVIDER_LABELS[item],
    valuePrefix: `${item}:`,
    options: settings.providers[item].models,
  }));

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <ModelPicker
        value={value}
        groups={groups}
        onValueChange={(next) => void pick(next)}
        placeholder="Pick a model"
        ariaLabel="Model"
        disabled={update.isPending}
        className={cn("h-8 w-auto max-w-[11rem] gap-1 text-xs font-semibold", className)}
      />
      {!onError && <LearnInlineError message={localError} onDismiss={() => setLocalError(null)} />}
    </div>
  );
}

/** Shown when the member has no AI key: Learn's AI runs on their own key. */
export function AiNeedsKey({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="flex items-center gap-2 border-b bg-primary/5 px-3 py-2 text-xs" data-testid="ai-needs-key">
        <p className="min-w-0 flex-1 text-muted-foreground">Add your Gemini, Claude, or OpenAI key to ask questions.</p>
        <Button asChild size="sm" variant="outline" className="h-7 shrink-0 text-xs font-bold">
          <Link href="/learn/settings">Add a key</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col items-start justify-center gap-3 p-6 text-left" data-testid="ai-needs-key">
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-bold">Add your AI key</p>
        <p className="text-xs text-muted-foreground">
          Learn&apos;s AI runs on your own Gemini, Claude, or OpenAI key, so you choose the model and your AI company
          bills you directly. Gemini has a free plan.
        </p>
      </div>
      <Button asChild size="sm" className="font-bold">
        <Link href="/learn/settings">Add a key</Link>
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- a chat's options

export function AiChatMenu({
  chat,
  onDeleted,
  onError,
}: {
  chat: LearnAiChat;
  onDeleted: () => void;
  onError?: (message: string | null) => void;
}) {
  const [dialog, setDialog] = useState<"rename" | "documents" | "delete" | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteChat = useDeleteAiChat();

  const remove = async () => {
    setDeleteError(null);
    onError?.(null);
    try {
      await deleteChat.mutateAsync(chat.id);
      toast.success("Chat deleted.");
      setDialog(null);
      onDeleted();
    } catch (error) {
      const msg = getErrorMessage(error, "We couldn't delete the chat.");
      setDialog(null);
      if (onError) onError(msg);
      else setDeleteError(msg);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 shrink-0 px-2 text-xs font-bold tabular-nums"
        onClick={() => setDialog("documents")}
        title="Other documents this chat reads"
      >
        <span>
          {chat.contextDocuments.length}/{LEARN_AI_CONTEXT_DOCUMENTS_MAX}
        </span>
        <span className="sr-only">documents</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Chat options">
            <MoreVertical className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setDialog("rename")}>Rename chat</DropdownMenuItem>
          <DropdownMenuItem onClick={() => setDialog("documents")}>Documents it reads</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setDialog("delete")} className="text-destructive focus:text-destructive">
            Delete chat
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {!onError && deleteError && (
        <LearnInlineError message={deleteError} onDismiss={() => setDeleteError(null)} />
      )}
      {dialog === "rename" && <RenameChatDialog chat={chat} onClose={() => setDialog(null)} />}
      {dialog === "documents" && <ContextDocumentsDialog chat={chat} onClose={() => setDialog(null)} />}
      <ConfirmDeleteDialog
        open={dialog === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Delete this chat?"
        description={`"${chat.title}" and all its messages will be deleted for good.`}
        confirmLabel="Delete chat"
        pending={deleteChat.isPending}
        onConfirm={() => void remove()}
      />
    </>
  );
}

function RenameChatDialog({ chat, onClose }: { chat: LearnAiChat; onClose: () => void }) {
  const update = useUpdateAiChat();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<AiChatTitleFormValues>({
    resolver: zodResolver(aiChatTitleSchema) as Resolver<AiChatTitleFormValues>,
    values: { title: chat.title },
  });
  const titleVal = useWatch({ control: form.control, name: "title" }) ?? "";

  const onSubmit = async (values: AiChatTitleFormValues) => {
    setFormError(null);
    try {
      await update.mutateAsync({ chatId: chat.id, title: values.title });
      toast.success("Chat renamed.");
      onClose();
    } catch (error) {
      setFormError(getErrorMessage(error, "We couldn't rename the chat."));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename chat</DialogTitle>
          <DialogDescription>A name helps you find this chat again.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <LearnInlineError message={formError} onDismiss={() => setFormError(null)} />
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel>Chat name</FormLabel>
                    <FieldCounter count={titleVal.length} max={LEARN_AI_CHAT_TITLE_MAX_LENGTH} />
                  </div>
                  <FormControl>
                    <Input
                      {...field}
                      maxLength={LEARN_AI_CHAT_TITLE_MAX_LENGTH}
                      aria-label="Chat name"
                      autoFocus
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={update.isPending || !titleVal.trim()} className="font-bold">
                {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function ContextDocumentsDialog({ chat, onClose }: { chat: LearnAiChat; onClose: () => void }) {
  const update = useUpdateAiChat();
  const [search, setSearch] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(chat.contextDocuments.map((document) => document.id));
  const [openShelves, setOpenShelves] = useState<Record<string, boolean>>({});
  const { data: shelvesData, isLoading: shelvesLoading } = useShelves();
  const { data, isLoading: docsLoading } = useDocuments(null, "");
  const isLoading = shelvesLoading || docsLoading;

  const full = chosen.length >= LEARN_AI_CONTEXT_DOCUMENTS_MAX;
  const term = search.trim().toLowerCase();

  const shelfGroups = useMemo(() => {
    const shelves = shelvesData?.data.shelves ?? [];
    const allDocs = (data?.data.documents ?? []).filter((document) => document.id !== chat.documentId);
    const docsByShelf = new Map<string, typeof allDocs>();
    for (const doc of allDocs) {
      const bucket = docsByShelf.get(doc.shelfId) ?? [];
      bucket.push(doc);
      docsByShelf.set(doc.shelfId, bucket);
    }

    const groups: Array<{ id: string; name: string; documents: typeof allDocs }> = [];
    const seen = new Set<string>();
    for (const shelf of shelves) {
      seen.add(shelf.id);
      const shelfDocs = docsByShelf.get(shelf.id) ?? [];
      if (shelfDocs.length === 0) continue;
      if (term) {
        const shelfMatches = shelf.name.toLowerCase().includes(term);
        const filteredDocs = shelfMatches
          ? shelfDocs
          : shelfDocs.filter((doc) => doc.title.toLowerCase().includes(term));
        if (filteredDocs.length > 0) {
          groups.push({ id: shelf.id, name: shelf.name, documents: filteredDocs });
        }
      } else {
        groups.push({ id: shelf.id, name: shelf.name, documents: shelfDocs });
      }
    }

    // Any remaining documents whose shelf isn't in personal shelves (fallback bucket)
    const ungrouped: typeof allDocs = [];
    for (const [shelfId, shelfDocs] of docsByShelf.entries()) {
      if (seen.has(shelfId)) continue;
      const filteredDocs = term
        ? shelfDocs.filter((doc) => doc.title.toLowerCase().includes(term))
        : shelfDocs;
      ungrouped.push(...filteredDocs);
    }
    if (ungrouped.length > 0) {
      groups.push({ id: "__other__", name: "Other documents", documents: ungrouped });
    }

    return groups;
  }, [shelvesData, data, chat.documentId, term]);

  const isShelfOpen = (shelfId: string, docs: Array<{ id: string }>) => {
    if (term) return true;
    if (shelfId in openShelves) return openShelves[shelfId];
    return docs.some((doc) => chosen.includes(doc.id)) || shelfGroups.length === 1;
  };

  const toggleShelf = (shelfId: string, currentlyOpen: boolean) => {
    setOpenShelves((current) => ({ ...current, [shelfId]: !currentlyOpen }));
  };

  const toggle = (documentId: string) => {
    setChosen((current) =>
      current.includes(documentId) ? current.filter((value) => value !== documentId) : [...current, documentId],
    );
  };

  const save = async () => {
    setSaveError(null);
    try {
      await update.mutateAsync({ chatId: chat.id, contextDocumentIds: chosen });
      toast.success(chosen.length === 0 ? "The chat reads no other documents." : "Documents saved.");
      onClose();
    } catch (error) {
      setSaveError(getErrorMessage(error, "We couldn't save the documents."));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Documents this chat reads</DialogTitle>
          <DialogDescription>
            {chat.documentTitle
              ? `Besides "${chat.documentTitle}", open a shelf and pick up to ${LEARN_AI_CONTEXT_DOCUMENTS_MAX} more. The AI reads the pages that match each question.`
              : `Open a shelf and pick up to ${LEARN_AI_CONTEXT_DOCUMENTS_MAX} documents. The AI reads the pages that match each question.`}
          </DialogDescription>
        </DialogHeader>
        <LearnInlineError message={saveError} onDismiss={() => setSaveError(null)} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a shelf or document..."
            className="pl-9"
            aria-label="Find a shelf or document"
          />
        </div>
        <div className="max-h-72 divide-y overflow-y-auto border" aria-label="Your documents">
          {isLoading && (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {!isLoading && shelfGroups.length === 0 && (
            <p className="px-3 py-4 text-left text-sm text-muted-foreground">No documents found.</p>
          )}
          {!isLoading &&
            shelfGroups.map((group) => {
              const expanded = isShelfOpen(group.id, group.documents);
              const selectedInShelf = group.documents.filter((doc) => chosen.includes(doc.id)).length;
              return (
                <div key={group.id}>
                  <button
                    type="button"
                    onClick={() => toggleShelf(group.id, expanded)}
                    aria-expanded={expanded}
                    className="flex w-full items-center gap-2 bg-muted/25 px-2.5 py-2 text-left text-xs font-bold transition-colors hover:bg-accent"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{group.name}</span>
                    {selectedInShelf > 0 && (
                      <span className="shrink-0 bg-primary/15 px-1.5 py-px text-[11px] font-semibold text-primary tabular-nums">
                        {selectedInShelf} picked
                      </span>
                    )}
                    <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums">
                      {group.documents.length}
                    </span>
                  </button>
                  {expanded && (
                    <ul className="space-y-0.5 border-t bg-background/40 p-1">
                      {group.documents.map((document) => {
                        const checked = chosen.includes(document.id);
                        const disabled = !checked && full;
                        return (
                          <li key={document.id}>
                            <label
                              className={cn(
                                "flex cursor-pointer items-center gap-3 px-2 py-2 pl-6 text-sm hover:bg-accent",
                                disabled && "cursor-not-allowed opacity-50",
                              )}
                            >
                              <Checkbox
                                checked={checked}
                                disabled={disabled}
                                onCheckedChange={() => toggle(document.id)}
                              />
                              <span className="min-w-0 flex-1 truncate">{document.title}</span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {LEARN_KIND_LABELS[document.kind]}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
        </div>
        <p className="text-xs text-muted-foreground">
          {chosen.length} of {LEARN_AI_CONTEXT_DOCUMENTS_MAX} chosen
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={update.isPending} className="font-bold">
            {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
