// src/components/layouts/learn/LearnGate.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GraduationCap, Loader2 } from "lucide-react";

import { useMe } from "@/lib/features/auth/authQueries";
import { Button } from "@/components/ui/button";

// Everything in Learn is personal (your library, your classes): logged-out visitors
// get a way in, then come back to the same page.
export default function LearnGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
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
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-4 border bg-card p-8 text-center">
          <span className="flex h-12 w-12 items-center justify-center bg-primary/15 text-primary">
            <GraduationCap className="h-6 w-6" />
          </span>
          <h1 className="text-2xl font-bold">Learn on Far Farm Land</h1>
          <p className="text-sm text-muted-foreground">
            Keep your books, notes and course files on shelves, read them anywhere, and share them with others.
            Log in to open your library.
          </p>
          <div className="flex gap-2">
            <Button asChild className="font-bold">
              <Link href={`/login?callbackUrl=${encodeURIComponent(pathname)}`}>Log in</Link>
            </Button>
            <Button asChild variant="outline" className="font-bold">
              <Link href="/register">Create an account</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
