//src/components/layouts/header/Header.tsx
"use client";

import MobileSidebar from "@/components/layouts/sidebar/MobileSidebar";
import ThemeToggler from "./ThemeToggler";
import { UserNav } from "./UserNav";
import { useMe } from "@/lib/features/auth/authQueries";
import NotificationBell from "@/components/layouts/pages/notifications/NotificationBell";
import Link from "next/link";
import { cn, formatVersion } from "@/lib/utils";
import { useLatestVersion } from "@/lib/features/updates/updateQueries";

const CornerFlourish = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 40 40"
    className={cn(
      "absolute w-8 h-8 pointer-events-none text-primary/40 z-30",
      className,
    )}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
  >
    <path d="M38 2H10C5.58 2 2 5.58 2 10V38" />
    <path d="M30 6H12C8.68 6 6 8.68 6 12V30" />
  </svg>
);

const MeasurementRuler = () => (
  <div
    className="absolute top-0 left-0 w-full h-2 opacity-20 pointer-events-none"
    style={{
      backgroundImage: `
        repeating-linear-gradient(90deg, var(--primary) 0, var(--primary) 1px, transparent 1px, transparent 40px),
        repeating-linear-gradient(90deg, var(--primary) 0, var(--primary) 1px, transparent 1px, transparent 10px)
      `,
      backgroundSize: "100% 100%, 100% 60%",
      backgroundRepeat: "repeat-x",
    }}
  />
);

export default function Header() {
  const { data: currentUser, isLoading: meLoading } = useMe();
  const isHydrated = !meLoading;
  const { data: latest } = useLatestVersion();
  // Only a version the team really published; none yet (or not loaded) -> no number.
  const version = latest?.version ? formatVersion(latest.version) : null;

  return (
    <header className="relative w-full border-b border-border/80 bg-background/60 shadow-sm backdrop-blur-lg z-50 overflow-visible">
      <MeasurementRuler />

      <CornerFlourish className="-bottom-1.5 left-0 -rotate-90" />
      <CornerFlourish className="-bottom-1.5 right-0 rotate-180" />

      <div className="flex h-16 items-center justify-between px-4 relative">
        <div className="flex items-center gap-4">
          <MobileSidebar />

          <div className="hidden sm:block">
            {isHydrated && currentUser ? (
              <h1 className="text-lg font-semibold text-foreground">
                Welcome back,{" "}
                <span className="text-primary font-bold">
                  {currentUser.displayName}
                </span>
              </h1>
            ) : (
              <h1 className="text-lg font-semibold text-foreground">
                Welcome to Far Farm Land
              </h1>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 md:gap-4">
          <Link
            href={latest?.updateId ? `/updates/${latest.updateId}` : "/updates"}
            className="hidden md:inline-flex items-center border bg-muted/40 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            {version ? `Version : ${version}` : "Updates"}
          </Link>
          <div className="flex items-center border-x border-dashed border-primary/20 px-2 h-10">
            <ThemeToggler />
          </div>

          {isHydrated && currentUser && <NotificationBell />}

          <div className="relative p-1 border border-dashed border-primary/30 ml-2">
            {isHydrated ? (
              <UserNav />
            ) : (
              <div className="h-9 w-9 bg-muted animate-pulse" />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
