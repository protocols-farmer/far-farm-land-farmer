// src/components/shared/editor/CodeLanguagePicker.tsx
//
// The code block's language picker: a shadcn combobox (Popover + Command).
// Search matches names ("C++"), ids ("cpp") and short aliases ("js", "py", "sh").
// Keyboard: type to filter, Up / Down to move, Enter to choose, Esc to close.
"use client";

import React, { useRef, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  CODE_LANGUAGE_OPTIONS,
  LANGUAGE_ALIASES,
  getLanguageLabel,
} from "@/lib/editor/codeLanguages";

/** Every short name a language can be found by ("javascript" -> ["javascript", "js", "jsx", "mjs"]). */
const searchWordsOf = (value: string): string[] => [
  value,
  ...Object.keys(LANGUAGE_ALIASES).filter((alias) => LANGUAGE_ALIASES[alias] === value),
];

const AUTO_LABEL = "Detect automatically";

interface CodeLanguagePickerProps {
  value: string | null;
  onChange: (language: string | null) => void;
  /** Called after the list closes because a language was chosen. */
  onChosen?: () => void;
}

export default function CodeLanguagePicker({ value, onChange, onChosen }: CodeLanguagePickerProps) {
  const [open, setOpen] = useState(false);
  const chosenRef = useRef(false);

  const handleOpenChange = (next: boolean) => {
    if (next) chosenRef.current = false;
    setOpen(next);
  };

  const choose = (language: string | null) => {
    onChange(language);
    chosenRef.current = true;
    setOpen(false);
  };

  const currentLabel = value ? getLanguageLabel(value) : AUTO_LABEL;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Code language: ${currentLabel}`}
          className="inline-flex max-w-[60%] items-center gap-1.5 border bg-background px-2 py-0.5 text-xs font-bold text-foreground transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary data-[state=open]:border-primary"
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronsUpDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        className="w-60 p-0"
        onCloseAutoFocus={(e) => {
          // After a choice, go back to writing code instead of to this button.
          if (chosenRef.current && onChosen) {
            e.preventDefault();
            onChosen();
          }
        }}
      >
        {/* Opens on the current language: cmdk highlights the item whose value matches. */}
        <Command defaultValue={currentLabel}>
          <CommandInput placeholder="Search languages..." />
          <CommandList className="max-h-64">
            <CommandEmpty className="px-3 py-6 text-center text-xs text-muted-foreground">
              No language found. Try a short name like &quot;js&quot; or &quot;py&quot;.
            </CommandEmpty>

            <CommandGroup>
              <CommandItem
                value={AUTO_LABEL}
                keywords={["auto", "detect", "none"]}
                onSelect={() => choose(null)}
              >
                <Check className={cn("text-primary", value !== null && "invisible")} />
                {AUTO_LABEL}
              </CommandItem>
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Languages">
              {CODE_LANGUAGE_OPTIONS.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.label}
                  keywords={searchWordsOf(option.value)}
                  onSelect={() => choose(option.value)}
                >
                  <Check className={cn("text-primary", value !== option.value && "invisible")} />
                  <span className="truncate">{option.label}</span>
                  {option.value !== option.label.toLowerCase() && (
                    <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                      {option.value}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
