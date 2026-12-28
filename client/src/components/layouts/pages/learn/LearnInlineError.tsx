// src/components/layouts/pages/learn/LearnInlineError.tsx
//
// Shared inline error alert for Learn pages, panels, and dialogs (replaces fleeting toasts).
"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export function LearnInlineError({
  message,
  onDismiss,
  className,
}: {
  message: string | null;
  onDismiss?: () => void;
  className?: string;
}) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start justify-between gap-2 border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive",
        className,
      )}
    >
      <p className="min-w-0 whitespace-pre-wrap break-words">{message}</p>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="shrink-0 opacity-75 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
