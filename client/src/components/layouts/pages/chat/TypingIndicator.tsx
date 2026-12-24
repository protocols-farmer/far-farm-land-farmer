// src/components/layouts/pages/chat/TypingIndicator.tsx
"use client";

import { useEffect, useState } from "react";

import { useChatStore } from "@/lib/stores/chatStore";

/** "amara is typing…", "amara and jonas…", "amara, jonas and mei…", then "Several people…". */
export const typingText = (names: string[]) => {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
  return "Several people are typing…";
};

// A quiet line just above the message box. Each person shows for a few seconds after
// their last typing signal.
export default function TypingIndicator({ className }: { className?: string }) {
  const typingUsers = useChatStore((state) => state.typingUsers);
  const [now, setNow] = useState(() => Date.now());
  const hasAny = Object.keys(typingUsers).length > 0;

  // While someone may be typing, re-check every second who still is.
  useEffect(() => {
    if (!hasAny) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasAny]);

  const names = Object.values(typingUsers)
    .filter((t) => t.until > now)
    .map((t) => t.username);
  const text = typingText(names);
  if (!text) return null;

  return (
    <div className={className} aria-live="polite">
      <span className="inline-flex items-center gap-1.5 bg-card/90 px-2 py-0.5 text-xs text-muted-foreground">
        <span className="flex gap-0.5" aria-hidden>
          <span className="h-1 w-1 animate-bounce bg-muted-foreground [animation-delay:-0.3s]" />
          <span className="h-1 w-1 animate-bounce bg-muted-foreground [animation-delay:-0.15s]" />
          <span className="h-1 w-1 animate-bounce bg-muted-foreground" />
        </span>
        {text}
      </span>
    </div>
  );
}
