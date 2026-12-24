// src/components/shared/FieldCounter.tsx
//
// "12 / 150" next to a form label: turns red near the limit and when it is passed.
import { cn } from "@/lib/utils";

interface FieldCounterProps {
  count: number;
  max: number;
  /** Shown after the numbers, e.g. "tags". */
  unit?: string;
  className?: string;
}

export default function FieldCounter({ count, max, unit, className }: FieldCounterProps) {
  const nearLimit = count >= max * 0.9;
  return (
    <span
      aria-live="polite"
      className={cn(
        "text-xs font-bold tabular-nums",
        nearLimit ? "text-destructive" : "text-muted-foreground",
        className,
      )}
    >
      {count.toLocaleString()} / {max.toLocaleString()}
      {unit ? ` ${unit}` : ""}
    </span>
  );
}
