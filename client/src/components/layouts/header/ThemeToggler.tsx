//src/components/layouts/header/ThemeToggler.tsx
"use client";

import * as React from "react";
import { Moon, Sun, Loader2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useMe } from "@/lib/features/auth/authQueries";
import { useUpdateTheme } from "@/lib/features/profile/profileQueries";
import { getErrorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import toast from "react-hot-toast";

import { cn } from "@/lib/utils";

const CornerFlourish = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 40 40"
    className={cn(
      "absolute w-4 h-4 pointer-events-none text-primary/40 z-30",
      className,
    )}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
  >
    <path d="M38 2H10C5.58 2 2 5.58 2 10V38" />
    <path d="M30 6H12C8.68 6 6 8.68 6 12V30" />
  </svg>
);

function ThemeToggler() {
  const { setTheme } = useTheme();

  const { data: me } = useMe();
  const updateTheme = useUpdateTheme();
  const isLoading = updateTheme.isPending;

  // The page switches at once; a logged-in member's choice is also saved on the
  // account, so it follows them to their other devices.
  const handleThemeChange = (newTheme: "light" | "dark" | "system") => {
    setTheme(newTheme);
    if (!me) return;
    updateTheme.mutate(newTheme, {
      onError: (err) => {
        toast.error(getErrorMessage(err, "Couldn't save your theme. It still applies here."), {
          id: "theme-sync-error",
        });
      },
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          disabled={isLoading}
          className="relative transition-colors border border-border/80 hover:bg-accent overflow-visible"
        >
          <CornerFlourish className="-top-1 -left-1 rotate-0" />
          <CornerFlourish className="-bottom-1 -right-1 rotate-180" />

          <Sun className="h-[1.2rem] w-[1.2rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
          <Moon className="absolute h-[1.2rem] w-[1.2rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />

          {isLoading && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
              <Loader2 className="h-3 w-3 animate-spin text-primary" />
            </span>
          )}
          <span className="sr-only">Toggle theme</span>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className="font-bold border border-border"
      >
        <DropdownMenuItem
          onClick={() => handleThemeChange("light")}
          className="cursor-pointer text-xs"
        >
          Light mode
</DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => handleThemeChange("dark")}
          className="cursor-pointer text-xs"
        >
          Dark mode
 </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => handleThemeChange("system")}
          className="cursor-pointer text-xs"
        >
          System
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default ThemeToggler;
