// src/components/layouts/learn/LearnTopBar.tsx
"use client";

import { useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, GraduationCap, Settings, Sparkles } from "lucide-react";

import { useMe } from "@/lib/features/auth/authQueries";
import { useClassInvites } from "@/lib/features/learn/learnClassesQueries";
import { readSitePath } from "@/lib/utils/lastSitePath";
import { cn } from "@/lib/utils";
import ThemeToggler from "@/components/layouts/header/ThemeToggler";
import { UserNav } from "@/components/layouts/header/UserNav";
import NotificationBell from "@/components/layouts/pages/notifications/NotificationBell";

// Learn's own slim bar, the same as chat's: back to the page people came from, the
// library, the AI chats, Learn's settings (AI keys and models), and the account
// controls.
const noSubscription = () => () => {};

export default function LearnTopBar() {
  const pathname = usePathname();
  const { data: currentUser, isLoading } = useMe();
  const { data: invitesData } = useClassInvites(Boolean(currentUser));
  const pendingInviteCount = invitesData?.data.invites.length ?? 0;
  const backHref = useSyncExternalStore(noSubscription, readSitePath, () => "/");

  const isClasses = pathname.startsWith("/learn/classes");
  const isAi = pathname.startsWith("/learn/ai");
  const isSettings = pathname.startsWith("/learn/settings");
  const isHome = pathname.startsWith("/learn") && !isClasses && !isAi && !isSettings;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-background/80 px-2 backdrop-blur-lg sm:gap-3 sm:px-3 md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto sm:gap-1">
        <Link
          href={backHref}
          className="inline-flex h-9 shrink-0 items-center gap-2 px-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:px-2"
          title="Back to Far Farm Land"
          aria-label="Back to site"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <Image src="/open.png" alt="" width={20} height={20} className="hidden shrink-0 sm:block" />
          <span className="hidden sm:inline">Back to site</span>
        </Link>
        <span className="mx-0.5 h-5 w-px shrink-0 bg-border sm:mx-1" aria-hidden />
        <Link
          href="/learn"
          className={cn(
            "inline-flex h-9 shrink-0 items-center whitespace-nowrap px-1.5 text-xs font-bold transition-colors hover:text-primary sm:px-2 sm:text-sm",
            isHome ? "text-primary" : "text-foreground",
          )}
        >
          Learn
        </Link>
        <Link
          href="/learn/classes"
          className={cn(
            "relative inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap px-1.5 text-xs font-semibold transition-colors hover:text-primary sm:gap-1.5 sm:px-2 sm:text-sm",
            isClasses ? "text-primary" : "text-muted-foreground",
          )}
        >
          <GraduationCap className="h-3.5 w-3.5 shrink-0" />
          Classes
          {pendingInviteCount > 0 && (
            <span
              className="flex h-4 min-w-4 items-center justify-center bg-primary px-1 text-[10px] font-bold text-primary-foreground"
              aria-label={`${pendingInviteCount} pending invites`}
            >
              {pendingInviteCount > 9 ? "9+" : pendingInviteCount}
            </span>
          )}
        </Link>
        <Link
          href="/learn/ai"
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap px-1.5 text-xs font-semibold transition-colors hover:text-primary sm:gap-1.5 sm:px-2 sm:text-sm",
            isAi ? "text-primary" : "text-muted-foreground",
          )}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          Ask AI
        </Link>
        <Link
          href="/learn/settings"
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 text-xs font-semibold transition-colors hover:text-primary sm:px-2 sm:text-sm",
            isSettings ? "text-primary" : "text-muted-foreground",
          )}
          aria-label="Learn settings"
          title="Learn settings"
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Settings</span>
        </Link>
      </div>

      <div className="flex shrink-0 items-center gap-1 md:gap-2">
        <ThemeToggler />
        {!isLoading && currentUser && <NotificationBell />}
        {isLoading ? <div className="h-8 w-8 animate-pulse bg-muted" /> : <UserNav />}
      </div>
    </header>
  );
}
