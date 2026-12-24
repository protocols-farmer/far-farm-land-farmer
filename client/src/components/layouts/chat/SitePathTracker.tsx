// src/components/layouts/chat/SitePathTracker.tsx
"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { rememberSitePath } from "@/lib/utils/lastSitePath";

// Placed in the main site's layout: remembers the page people are on, so chat's
// "Back to site" brings them back to it.
export default function SitePathTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const query = searchParams.toString();
    rememberSitePath(query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchParams]);

  return null;
}
