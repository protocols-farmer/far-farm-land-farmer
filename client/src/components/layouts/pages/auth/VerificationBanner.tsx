//src/components/pages/auth/VerificationBanner.tsx
"use client";

import React from "react";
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

  if (!user || user.emailVerified) return null;
  if (pathname === "/verify-email") return null;

  return (
    <div className="border-b bg-background px-4 py-2">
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
