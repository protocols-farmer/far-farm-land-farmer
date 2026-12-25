// src/components/layouts/pages/learn/bookshelf/ViewModeToggle.tsx
"use client";

import { Button } from "@/components/ui/button";
import type { LearnViewMode } from "./bookTypes";

export function ViewModeToggle({
  value,
  onChange,
}: {
  value: LearnViewMode;
  onChange: (next: LearnViewMode) => void;
}) {
  return (
    <div
      className="inline-flex items-center border bg-background p-0.5"
      role="group"
      aria-label="Library view mode"
    >
      <Button
        type="button"
        variant={value === "grid" ? "secondary" : "ghost"}
        size="sm"
        className="h-8 px-3 text-xs font-bold"
        onClick={() => onChange("grid")}
        aria-pressed={value === "grid"}
      >
        Grid
      </Button>
      <Button
        type="button"
        variant={value === "bookshelf" ? "secondary" : "ghost"}
        size="sm"
        className="h-8 px-3 text-xs font-bold"
        onClick={() => onChange("bookshelf")}
        aria-pressed={value === "bookshelf"}
      >
        Bookshelf
      </Button>
    </div>
  );
}
