// src/components/layouts/pages/profile/ProfileBackLink.tsx
"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { readProfileReturn } from "@/lib/features/profile/profileReturn";

// "Back to Book club": shown when the profile was opened from a chat room, a DM or the
// Friends tab, so people return exactly there instead of going through the sidebar.
export default function ProfileBackLink() {
  const searchParams = useSearchParams();
  const back = readProfileReturn(searchParams);
  if (!back) return null;

  return (
    <Link
      href={back.href}
      className="inline-flex max-w-full items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4 shrink-0" />
      <span className="truncate">Back to {back.label}</span>
    </Link>
  );
}
