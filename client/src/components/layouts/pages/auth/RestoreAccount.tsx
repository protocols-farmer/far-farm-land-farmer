// src/components/layouts/pages/auth/RestoreAccount.tsx
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import KeepAccount from "./KeepAccount";

type Pending = { restoreToken: string; deleteAfter: string };

/**
 * Where a Google/GitHub login lands when the account is scheduled for deletion. The
 * API puts the one-time token in the URL fragment (#token=...&deleteAfter=...), which
 * browsers never send to a server. It is read once, then removed from the address bar
 * and the history.
 */
export default function RestoreAccount() {
  const router = useRouter();
  // undefined = not read yet (the fragment only exists in the browser).
  const [pending, setPending] = useState<Pending | null | undefined>(undefined);

  // The fragment is cleared right after reading it, so it must be read exactly once:
  // React runs effects twice in development, and a second read would find it empty.
  const readOnce = useRef(false);

  useEffect(() => {
    if (readOnce.current) return;
    readOnce.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const restoreToken = params.get("token");
    const deleteAfter = params.get("deleteAfter");
    window.history.replaceState(null, "", window.location.pathname);
    // The fragment only exists in the browser, so it is read after mounting.
    setPending(restoreToken && deleteAfter ? { restoreToken, deleteAfter } : null);
  }, []);

  if (pending === undefined) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="animate-spin h-8 w-8 text-primary" />
      </div>
    );
  }

  if (pending === null) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background p-4">
        <Card className="w-full max-w-md border-border">
          <CardHeader className="space-y-2">
            <CardTitle className="text-lg font-semibold">This link has expired</CardTitle>
            <CardDescription>
              Please log in again. If your account is scheduled to be deleted, we&apos;ll
              ask whether you want to keep it.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Link href="/login" className={cn(buttonVariants(), "w-full")}>
              Log in
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <KeepAccount
      restoreToken={pending.restoreToken}
      deleteAfter={pending.deleteAfter}
      redirectTo="/profile"
      onDecline={() =>
        router.replace(
          `/login?status=deletion_still_scheduled&deleteAfter=${encodeURIComponent(pending.deleteAfter)}`,
        )
      }
    />
  );
}
