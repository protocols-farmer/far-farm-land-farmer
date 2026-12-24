//src/components/pages/posts/CommentForm.tsx
"use client";

import React, { useState, useEffect, useRef } from "react";
import { Send, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  COMMENT_TEXT_MAX_LENGTH,
  MENTION_PATTERN,
} from "@/lib/features/comment/commentQueries";

interface CommentFormProps {
  /** Resolves when saved; throws (after showing the error) when not. */
  onSubmit: (text: string) => Promise<void>;
  isLoading: boolean;
  initialText?: string;
  onCancel?: () => void;
  submitError?: string;
  placeholder?: string;
  submitButtonText?: string;
  compact?: boolean;
  autoFocus?: boolean;
}

// The textarea and the layer behind it must lay text out exactly alike, so the
// coloured @mentions sit under the typed ones.
const SHARED_TEXT_CLASSES =
  "w-full border px-3 py-2 pr-14 text-base md:text-sm leading-relaxed whitespace-pre-wrap break-words";

/** The text with every @name coloured, for the layer behind the textarea. */
const highlightMentions = (text: string) => {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <span key={start} className="text-primary font-semibold">
        {match[0]}
      </span>,
    );
    last = start + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  // A trailing newline needs something after it, or the layer is one line short.
  parts.push("​");
  return parts;
};

export default function CommentForm({
  onSubmit,
  isLoading,
  initialText = "",
  onCancel,
  submitError,
  placeholder = "Add a comment... (use @username to mention someone)",
  submitButtonText = "Post",
  compact = false,
  autoFocus = false,
}: CommentFormProps) {
  const [text, setText] = useState(initialText);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  // A new starting text (e.g. "@username " for another reply): start from it. Done
  // during render, not in an effect, so there is no extra render with the old text.
  const [syncedInitialText, setSyncedInitialText] = useState(initialText);
  if (initialText !== syncedInitialText) {
    setSyncedInitialText(initialText);
    setText(initialText);
  }

  useEffect(() => {
    if (!autoFocus) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    // Cursor after a prefilled "@username ".
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, [autoFocus]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!text.trim() || isLoading) return;
    try {
      await onSubmit(text.trim());
    } catch {
      // Kept as typed so nothing is lost; the caller showed the error.
      return;
    }
    if (!initialText) {
      setText("");
    }
  };

  const remainingChars = COMMENT_TEXT_MAX_LENGTH - text.length;

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("space-y-3", compact ? "mt-2" : "")}
    >
      <div className="relative">
        <div
          ref={backdropRef}
          aria-hidden="true"
          className={cn(
            SHARED_TEXT_CLASSES,
            "pointer-events-none absolute inset-0 overflow-hidden border-transparent text-foreground",
          )}
        >
          {highlightMentions(text)}
        </div>
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onScroll={(e) => {
            if (backdropRef.current) backdropRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          placeholder={placeholder}
          rows={compact ? 2 : 3}
          maxLength={COMMENT_TEXT_MAX_LENGTH}
          aria-label={placeholder}
          className={cn(
            SHARED_TEXT_CLASSES,
            "relative block max-h-60 resize-none overflow-y-auto border-input bg-transparent text-transparent caret-foreground shadow-xs outline-none transition-[color,box-shadow]",
            "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50 selection:bg-primary/20",
          )}
          disabled={isLoading}
          required
        />
        <div
          className={cn(
            "pointer-events-none absolute bottom-2.5 right-3 text-xs select-none",
            remainingChars < 50 ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {remainingChars}
        </div>
      </div>
      {submitError && <p className="text-xs text-destructive">{submitError}</p>}
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={isLoading}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          size={compact ? "sm" : "default"}
          disabled={isLoading || !text.trim()}
        >
          {isLoading ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Send className="mr-1.5 h-4 w-4" />
          )}
          {submitButtonText}
        </Button>
      </div>
    </form>
  );
}
