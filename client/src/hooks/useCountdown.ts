// src/hooks/useCountdown.ts
"use client";

import { useEffect, useState } from "react";

/** Whole seconds left until `until` (a Date.now() timestamp), ticking every second. */
export function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (until === null || until <= Date.now()) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);

  if (until === null) return 0;
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** The Date.now() timestamp `seconds` from now. Call it from event handlers, not render. */
export const deadlineIn = (seconds: number): number => Date.now() + seconds * 1000;

export const formatCountdown = (totalSeconds: number) => {
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
};
