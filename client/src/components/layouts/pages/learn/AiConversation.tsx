// src/components/layouts/pages/learn/AiConversation.tsx
//
// One AI chat: its messages (answers as Markdown, with the pages they read), the answer
// arriving as it is written, and the question box. The box can add what the member is
// looking at: the page they're on, the text they selected, and a picture (of the PDF
// page, a file, or pasted). Used beside a document (AiTutorPanel) and on /learn/ai.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import DOMPurify from "dompurify";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/linkify";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Camera,
  FileText,
  ImagePlus,
  Loader2,
  Square,
  TextQuote,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { type AiPendingAnswer, useAiAsk, useAiChat, useAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  LEARN_AI_IMAGE_MAX_BYTES,
  LEARN_AI_IMAGE_TYPES,
  LEARN_AI_PROVIDER_LABELS,
  LEARN_AI_QUESTION_MAX_LENGTH,
  type LearnAiMessage,
} from "@/lib/features/learn/learnTypes";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import FieldCounter from "@/components/shared/FieldCounter";
import { DictateButton, SpeakTextButton } from "./LearnAudioControls";

// Answers are Markdown; raw HTML in them is escaped, and the result sanitized again.
const md = new Remarkable({ html: false, typographer: true }).use(linkify);

function AiMarkdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const html = useMemo(() => DOMPurify.sanitize(md.render(text)), [text]);
  return (
    <div
      className={cn(
        "prose prose-sm prose-zinc max-w-none wrap-break-word dark:prose-invert prose-headings:font-semibold prose-p:my-2 prose-pre:bg-muted prose-pre:text-foreground prose-li:my-0.5",
        streaming && "ai-streaming",
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const STATUS_NOTES: Record<Exclude<LearnAiMessage["status"], "complete">, string> = {
  failed: "The AI stopped with a problem. This answer may be incomplete.",
  stopped: "You stopped this answer.",
  cut_short: "This answer hit the length limit. Ask the AI to go on.",
};

function Sources({ message }: { message: LearnAiMessage }) {
  if (message.sources.length === 0) return null;
  // Pages grouped per document: "soil-and-light p1, 2, 3".
  const groups = new Map<string, { title: string; pages: number[] }>();
  for (const source of message.sources) {
    const group = groups.get(source.documentId) ?? { title: source.title, pages: [] };
    group.pages.push(source.page);
    groups.set(source.documentId, group);
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      <BookOpen className="h-3 w-3 shrink-0" aria-hidden />
      <span>Read:</span>
      {[...groups.entries()].map(([documentId, group]) => (
        <span key={documentId} className="inline-flex items-center gap-1">
          <span className="max-w-40 truncate font-medium text-foreground/80">{group.title}</span>
          {group.pages.map((page) => (
            <Link
              key={page}
              href={`/learn/doc/${documentId}?page=${page}`}
              className="bg-muted px-1 tabular-nums hover:bg-accent hover:text-foreground"
              title={`Open page ${page}`}
            >
              p{page}
            </Link>
          ))}
        </span>
      ))}
    </div>
  );
}

function QuestionBubble({ message }: { message: LearnAiMessage }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] space-y-1.5 border border-primary/20 bg-primary/10 px-3 py-2 text-sm">
        {(message.pageNumber !== null || message.selection || message.hadImage) && (
          <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
            {message.pageNumber !== null && (
              <span className="inline-flex items-center gap-1 bg-background/70 px-1.5 py-0.5">
                <FileText className="h-3 w-3" /> Page {message.pageNumber}
              </span>
            )}
            {message.hadImage && (
              <span className="inline-flex items-center gap-1 bg-background/70 px-1.5 py-0.5">
                <Camera className="h-3 w-3" /> Picture
              </span>
            )}
          </div>
        )}
        {message.selection && (
          <blockquote className="line-clamp-3 border-l-2 border-primary/50 pl-2 text-xs italic text-muted-foreground">
            {message.selection}
          </blockquote>
        )}
        <p className="whitespace-pre-wrap wrap-break-word">{message.content}</p>
      </div>
    </div>
  );
}

function AnswerBlock({ message }: { message: LearnAiMessage }) {
  return (
    <div className="space-y-1" data-testid="ai-answer">
      {message.content !== "" && <AiMarkdown text={message.content} />}
      {message.status !== "complete" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          {message.content === "" && message.status === "failed"
            ? "The AI didn't answer this question."
            : STATUS_NOTES[message.status]}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Sources message={message} />
        {message.content !== "" && <SpeakTextButton text={message.content} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the question box

export interface AiAskContext {
  /** The PDF page being read (sent with the question when "About page N" is on). */
  currentPage?: number;
  /** Text selected in the document. */
  selection?: string;
  onClearSelection?: () => void;
  /** A picture of the page being read (PDFs). */
  capturePage?: () => Promise<Blob | null>;
}

function Composer({
  ask,
  context,
  disabledReason,
  placeholder,
}: {
  ask: ReturnType<typeof useAiAsk>;
  context: AiAskContext;
  disabledReason: string | null;
  placeholder: string;
}) {
  const { send, stop, isAsking } = ask;
  const [text, setText] = useState("");
  const [aboutPage, setAboutPage] = useState(true);
  const [image, setImage] = useState<Blob | null>(null);
  const [capturing, setCapturing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageUrl = useMemo(() => (image ? URL.createObjectURL(image) : null), [image]);
  useEffect(() => () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  const takeImage = (blob: Blob) => {
    if (!LEARN_AI_IMAGE_TYPES.includes(blob.type)) {
      toast.error("Pictures must be PNG, JPEG or WebP.");
      return;
    }
    if (blob.size > LEARN_AI_IMAGE_MAX_BYTES) {
      toast.error("That picture is over 4 MB.");
      return;
    }
    setImage(blob);
  };

  const captureThisPage = async () => {
    if (!context.capturePage) return;
    setCapturing(true);
    try {
      const blob = await context.capturePage();
      if (blob) takeImage(blob);
      else toast.error("This page isn't drawn yet. Scroll to it and try again.");
    } finally {
      setCapturing(false);
    }
  };

  const submit = async () => {
    const question = text.trim();
    if (!question || isAsking || disabledReason) return;
    const pageNumber = context.currentPage !== undefined && aboutPage ? context.currentPage : undefined;
    const selection = context.selection;
    const picture = image ?? undefined;
    setText("");
    setImage(null);
    context.onClearSelection?.();
    try {
      await send({ text: question, pageNumber, selection, image: picture });
    } catch (error) {
      toast.error(getErrorMessage(error, "The AI couldn't answer. Please try again."));
    }
  };

  const tooLong = text.length > LEARN_AI_QUESTION_MAX_LENGTH;

  return (
    <div className="shrink-0 border-t bg-card/60 p-3">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {context.currentPage !== undefined && (
            <button
              type="button"
              onClick={() => setAboutPage((value) => !value)}
              aria-pressed={aboutPage}
              className={cn(
                "inline-flex items-center gap-1 border px-2 py-1 transition-colors",
                aboutPage ? "border-primary/40 bg-primary/10 text-foreground" : "text-muted-foreground line-through",
              )}
              title={aboutPage ? "The AI reads this page and the ones around it" : "The AI reads the first pages"}
            >
              <FileText className="h-3 w-3" /> About page {context.currentPage}
            </button>
          )}
          {context.selection && (
            <span className="inline-flex max-w-full items-center gap-1 border border-primary/40 bg-primary/10 px-2 py-1">
              <TextQuote className="h-3 w-3 shrink-0" />
              <span className="max-w-52 truncate" title={context.selection}>
                Selected: &ldquo;{context.selection}&rdquo;
              </span>
              <button
                type="button"
                onClick={context.onClearSelection}
                aria-label="Remove the selected text"
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {image && imageUrl && (
            <span className="inline-flex items-center gap-1.5 border border-primary/40 bg-primary/10 py-0.5 pl-0.5 pr-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob: URL) */}
              <img src={imageUrl} alt="The picture to send" className="h-6 w-6 object-cover" />
              Picture
              <button
                type="button"
                onClick={() => setImage(null)}
                aria-label="Remove the picture"
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
        <FieldCounter count={text.length} max={LEARN_AI_QUESTION_MAX_LENGTH} className="ml-auto" />
      </div>
      <div className="flex items-end gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0"
              aria-label="Add a picture"
              disabled={isAsking || capturing}
            >
              {capturing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
            {context.capturePage && context.currentPage !== undefined && (
              <DropdownMenuItem onClick={() => void captureThisPage()}>
                <Camera className="mr-2 h-4 w-4" /> Picture of page {context.currentPage}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
              <ImagePlus className="mr-2 h-4 w-4" /> Upload a picture
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={fileInputRef}
          type="file"
          accept={LEARN_AI_IMAGE_TYPES.join(",")}
          className="hidden"
          aria-label="Choose a picture"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) takeImage(file);
            event.target.value = "";
          }}
        />
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          onPaste={(event) => {
            const file = [...event.clipboardData.files].find((item) => item.type.startsWith("image/"));
            if (file) {
              event.preventDefault();
              takeImage(file);
            }
          }}
          placeholder={disabledReason ?? placeholder}
          disabled={disabledReason !== null}
          maxLength={LEARN_AI_QUESTION_MAX_LENGTH}
          rows={1}
          className="max-h-40 min-h-9 resize-none text-sm"
          aria-label="Your question"
        />
        <DictateButton
          compact
          label="Speak question"
          disabled={isAsking || disabledReason !== null}
          onTranscript={(piece) => setText((prev) => (prev.trim() ? `${prev.trim()} ${piece}` : piece))}
        />
        {isAsking ? (
          <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" onClick={stop} aria-label="Stop">
            <Square className="h-3.5 w-3.5 fill-current" />
          </Button>
        ) : (
          <Button
            type="button"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => void submit()}
            disabled={!text.trim() || tooLong || disabledReason !== null}
            aria-label="Send"
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
        )}
      </div>
      {tooLong && (
        <p className="mt-1 text-xs text-destructive">Please shorten the question.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the conversation

export default function AiConversation({
  chatId,
  context = {},
  emptyHint,
  starterPrompts,
  placeholder = "Ask a question...",
}: {
  chatId: string;
  context?: AiAskContext;
  emptyHint: string;
  starterPrompts?: string[];
  placeholder?: string;
}) {
  const { data, isLoading, isError, error } = useAiChat(chatId);
  const { data: settingsData } = useAiSettings();
  const settings = settingsData?.data.settings;
  const ask = useAiAsk(chatId);
  const chat = data?.data.chat;
  const scrollRef = useRef<HTMLDivElement>(null);

  let disabledReason: string | null = null;
  // The chat's AI (else the member's default) needs the member's own key.
  if (settings && chat) {
    const provider = chat.provider ?? settings.provider;
    if (provider === null) {
      disabledReason = "Add your Gemini or Claude key in Learn settings to ask questions.";
    } else if (!settings.providers[provider].hasKey) {
      disabledReason = `Add your ${LEARN_AI_PROVIDER_LABELS[provider]} key in Learn settings, or pick another model.`;
    }
  }

  const sendStarterPrompt = async (prompt: string) => {
    if (disabledReason !== null || ask.isAsking) return;
    try {
      await ask.send({ text: prompt });
    } catch (err) {
      toast.error(getErrorMessage(err, "The AI couldn't answer just now."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AiMessages
        chatId={chatId}
        pending={ask.pending}
        scrollRef={scrollRef}
        emptyHint={emptyHint}
        starterPrompts={disabledReason === null ? starterPrompts : undefined}
        onPickStarterPrompt={(prompt) => void sendStarterPrompt(prompt)}
        loading={isLoading}
      />
      {isError && (
        <p className="px-4 py-2 text-xs text-destructive">{getErrorMessage(error, "We couldn't load this chat.")}</p>
      )}
      {chat && <Composer ask={ask} context={context} disabledReason={disabledReason} placeholder={placeholder} />}
    </div>
  );
}

function AiMessages({
  chatId,
  pending,
  scrollRef,
  emptyHint,
  starterPrompts,
  onPickStarterPrompt,
  loading,
}: {
  chatId: string;
  pending: AiPendingAnswer | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  emptyHint: string;
  starterPrompts?: string[];
  onPickStarterPrompt?: (prompt: string) => void;
  loading: boolean;
}) {
  const { data } = useAiChat(chatId);
  const messages = data?.data.chat.messages ?? [];

  // Keep the newest words in view while the answer is written (unless the member
  // scrolled up to read).
  const stickRef = useRef(true);
  useEffect(() => {
    const element = scrollRef.current;
    if (element && stickRef.current) element.scrollTop = element.scrollHeight;
  }, [messages.length, pending?.answer, pending?.question.id, scrollRef]);

  return (
    <div
      ref={scrollRef}
      onScroll={(event) => {
        const element = event.currentTarget;
        stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
      }}
      className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4"
      aria-live="polite"
      data-testid="ai-messages"
    >
      {loading && (
        <div className="flex justify-center py-8" role="status" aria-label="Loading the chat">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}
      {!loading && messages.length === 0 && !pending && (
        <div className="space-y-4 py-6 text-left">
          <p className="text-sm text-muted-foreground">{emptyHint}</p>
          {starterPrompts && starterPrompts.length > 0 && onPickStarterPrompt && (
            <div className="flex max-w-xl flex-wrap gap-2">
              {starterPrompts.map((prompt) => (
                <Button
                  key={prompt}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto whitespace-normal py-1.5 text-left text-xs font-medium"
                  onClick={() => onPickStarterPrompt(prompt)}
                >
                  {prompt}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {messages.map((message) =>
        message.role === "user" ? (
          <QuestionBubble key={message.id} message={message} />
        ) : (
          <AnswerBlock key={message.id} message={message} />
        ),
      )}
      {pending && (
        <>
          <QuestionBubble message={pending.question} />
          <div className="space-y-1" data-testid="ai-pending">
            {pending.answer === "" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" /> Thinking...
              </p>
            ) : (
              <AiMarkdown text={pending.answer} streaming />
            )}
          </div>
        </>
      )}
    </div>
  );
}
