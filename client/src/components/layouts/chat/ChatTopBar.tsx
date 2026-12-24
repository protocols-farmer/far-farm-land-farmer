// src/components/layouts/chat/ChatTopBar.tsx
"use client";

import { useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import ChatUnreadBadge from "@/components/layouts/pages/chat/ChatUnreadBadge";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { useMe } from "@/lib/features/auth/authQueries";
import { readSitePath } from "@/lib/utils/lastSitePath";
import { cn } from "@/lib/utils";
import ThemeToggler from "@/components/layouts/header/ThemeToggler";
import { UserNav } from "@/components/layouts/header/UserNav";
import NotificationBell from "@/components/layouts/pages/notifications/NotificationBell";

// Chat's own slim bar, in place of the site's sidebar, header and footer: a clear way
// back to the site (to the page people came from), the chat home, and the account
// controls people expect everywhere.
// The saved page only changes outside chat, so there is nothing to listen to here.
const noSubscription = () => () => {};

export default function ChatTopBar() {
  const pathname = usePathname();
  const { data: currentUser, isLoading } = useMe();
  // The tab's last site page; the server can't know it, so it renders the home page.
  const backHref = useSyncExternalStore(noSubscription, readSitePath, () => "/");

  const isLobby = pathname === "/chat";

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-background/80 px-3 backdrop-blur-lg md:px-4">
      <div className="flex min-w-0 items-center gap-1">
        <Link
          href={backHref}
          className="inline-flex h-9 items-center gap-2 px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title="Back to Far Farm Land"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" />
          <Image src="/open.png" alt="" width={20} height={20} className="shrink-0" />
          <span className="hidden sm:inline">Back to site</span>
        </Link>
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <Link
          href="/chat"
          className={cn(
            "inline-flex h-9 items-center px-2 text-sm font-bold transition-colors hover:text-primary",
            isLobby ? "text-primary" : "text-foreground",
          )}
        >
          Chat
          <ChatUnreadBadge className="ml-1.5" />
        </Link>
      </div>

      <div className="flex items-center gap-1 md:gap-2">
        <ThemeToggler />
        {!isLoading && currentUser && <NotificationBell />}
        {isLoading ? <div className="h-8 w-8 animate-pulse bg-muted" /> : <UserNav />}
      </div>
    </header>
  );
}
