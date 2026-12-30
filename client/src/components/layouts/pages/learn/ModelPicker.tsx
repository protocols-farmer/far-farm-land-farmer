// src/components/layouts/pages/learn/ModelPicker.tsx
//
// Searchable model picker built on shadcn Popover for live-synced provider model lists.
// Supports both single-list mode (Settings defaults, TTS/STT models) and grouped
// multi-provider mode (AI Tutor, Ask AI, Homework AI Grading).
"use client";

import { useId, useMemo, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import type { LearnAiModelOption } from "@/lib/features/learn/learnTypes";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ModelPickerGroup {
  key: string;
  label: string;
  /** Optional prefix prepended to option.id (e.g. "gemini:" -> "gemini:gemini-3.5-flash-lite"). */
  valuePrefix?: string;
  options: LearnAiModelOption[];
}

export function ModelPicker({
  value,
  onValueChange,
  options,
  groups,
  placeholder = "Pick a model",
  ariaLabel,
  disabled,
  align = "end",
  className,
}: {
  value: string | undefined;
  onValueChange: (next: string) => void;
  options?: LearnAiModelOption[];
  groups?: ModelPickerGroup[];
  placeholder?: string;
  ariaLabel: string;
  disabled?: boolean;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listboxId = useId();

  const resolvedGroups = useMemo<ModelPickerGroup[]>(() => {
    if (groups && groups.length > 0) return groups;
    return [{ key: "default", label: "", options: options ?? [] }];
  }, [groups, options]);

  const totalCount = useMemo(
    () => resolvedGroups.reduce((sum, g) => sum + g.options.length, 0),
    [resolvedGroups],
  );

  const selectedLabel = useMemo(() => {
    if (!value) return null;
    for (const g of resolvedGroups) {
      const prefix = g.valuePrefix ?? "";
      for (const opt of g.options) {
        if (`${prefix}${opt.id}` === value) {
          return opt.label;
        }
      }
    }
    return value.includes(":") ? value.split(":").slice(1).join(":") : value;
  }, [resolvedGroups, value]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return resolvedGroups.filter((g) => g.options.length > 0);
    return resolvedGroups
      .map((g) => ({
        ...g,
        options: g.options.filter(
          (opt) =>
            opt.label.toLowerCase().includes(q) ||
            opt.id.toLowerCase().includes(q) ||
            g.label.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.options.length > 0);
  }, [resolvedGroups, query]);

  const visibleCount = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + g.options.length, 0),
    [filteredGroups],
  );

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  const handleSelect = (nextValue: string) => {
    onValueChange(nextValue);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-9 items-center justify-between gap-2 border border-input bg-background px-3 py-1.5 text-left text-xs font-semibold text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
        >
          <span className={cn("min-w-0 truncate", !selectedLabel && "text-muted-foreground")}>
            {selectedLabel ?? placeholder}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-80 max-w-[90vw] p-0" sideOffset={4}>
        <div className="border-b p-2">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search models..."
            aria-label="Search models"
            className="h-8 text-xs"
            autoFocus
          />
          <p className="mt-1.5 px-0.5 text-[11px] text-muted-foreground">
            {query.trim() ? `${visibleCount} of ${totalCount} models` : `${totalCount} models`}
          </p>
        </div>
        <div id={listboxId} role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto p-1">
          {filteredGroups.length === 0 ? (
            <p className="px-2.5 py-4 text-left text-xs text-muted-foreground">No matching models.</p>
          ) : (
            filteredGroups.map((group) => {
              const prefix = group.valuePrefix ?? "";
              const items = group.options.map((opt) => {
                const optionValue = `${prefix}${opt.id}`;
                const isSelected = optionValue === value;
                const showSubId = opt.label.toLowerCase() !== opt.id.toLowerCase();
                return (
                  <button
                    key={optionValue}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(optionValue)}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                      isSelected && "bg-accent/70 font-semibold",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{opt.label}</span>
                        {opt.isDefault && (
                          <span className="bg-primary/15 px-1 py-px text-[11px] font-semibold text-primary">
                            Default
                          </span>
                        )}
                      </span>
                      {showSubId && (
                        <span
                          aria-hidden="true"
                          className="block truncate font-mono text-[10px] font-normal text-muted-foreground"
                        >
                          {opt.id}
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                );
              });

              if (!group.label) {
                return <div key={group.key}>{items}</div>;
              }
              return (
                <div key={group.key} role="group" aria-label={group.label} className="pb-1 last:pb-0">
                  <p className="px-2.5 py-1 text-xs font-bold text-primary">{group.label}</p>
                  {items}
                </div>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
