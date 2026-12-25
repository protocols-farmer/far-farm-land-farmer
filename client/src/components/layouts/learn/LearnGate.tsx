// src/components/layouts/learn/LearnGate.tsx
"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

import { useMe } from "@/lib/features/auth/authQueries";
import { Button } from "@/components/ui/button";

function LearnGatePrompt() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const callbackUrl = encodeURIComponent(query ? `${pathname}?${query}` : pathname);

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-md flex-col items-start gap-4 border bg-card p-8 text-left">
        <p className="text-sm font-semibold text-primary">Learn</p>
        <h1 className="text-2xl font-bold">Learn on Far Farm Land</h1>
        <p className="text-sm text-muted-foreground">
          Keep your books, notes and course files on shelves, read them anywhere, and share them with others.
          Log in to open your library.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button asChild className="font-bold">
            <Link href={`/login?callbackUrl=${callbackUrl}`}>Log in</Link>
          </Button>
          <Button asChild variant="outline" className="font-bold">
            <Link href={`/register?callbackUrl=${callbackUrl}`}>Create an account</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

// Everything in Learn is personal (your library, your classes): logged-out visitors
// get a way in, then come back to the same page (including query parameters).
export default function LearnGate({ children }: { children: React.ReactNode }) {
  const { data: currentUser, isLoading } = useMe();

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Suspense fallback={null}>
        <LearnGatePrompt />
      </Suspense>
    );
  }

  return <>{children}</>;
}
