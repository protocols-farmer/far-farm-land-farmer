//src/components/pages/auth/VerificationBanner.tsx
"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "@/lib/features/auth/authQueries";
import { Button } from "@/components/ui/button";

/**
 * Shown to logged-in users whose email isn't verified yet. They can use the app, but
 * every profile change needs a verified email, so this sends them to enter the code.
 */
export default function VerificationBanner() {
  const { data: user } = useMe();
  const pathname = usePathname();
  const bannerRef = useRef<HTMLDivElement | null>(null);

  const visible = Boolean(user && !user.emailVerified && pathname !== "/verify-email");

  useEffect(() => {
    const root = document.documentElement;
    if (!visible || !bannerRef.current) {
      root.style.setProperty("--verification-banner-h", "0px");
      return;
    }
    const el = bannerRef.current;
    const sync = () => {
      root.style.setProperty(
        "--verification-banner-h",
        `${Math.ceil(el.getBoundingClientRect().height)}px`,
      );
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--verification-banner-h", "0px");
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div ref={bannerRef} className="border-b bg-background px-4 py-2">
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Your email is not verified. Verify it to edit your profile and email
          settings.
        </p>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <Link href="/verify-email">Verify email</Link>
        </Button>
      </div>
    </div>
  );
}
