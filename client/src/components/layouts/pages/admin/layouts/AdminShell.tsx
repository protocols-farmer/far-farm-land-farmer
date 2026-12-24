// src/components/layouts/pages/admin/layouts/AdminShell.tsx
//
// The admin area's frame: the sidebar and, before anything loads, the check that the
// person is an admin. Members and visitors see a short explanation instead. The API
// refuses them anyway (403); this only avoids showing pages that can't load.
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2 } from "lucide-react";

import AdminSidebar from "./AdminSidebar";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/features/auth/authQueries";
import { isAdminRole } from "@/lib/features/admin/adminQueries";

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const { data: me, isLoading } = useMe();
  const pathname = usePathname();

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  if (!me) {
    return (
      <EmptyState
        title="Please log in"
        description="The admin area is for the Far Farm Land team."
        action={
          <Button asChild>
            <Link href={`/login?callbackUrl=${encodeURIComponent(pathname ?? "/admin")}`}>Log in</Link>
          </Button>
        }
      />
    );
  }

  if (!isAdminRole(me.role)) {
    return (
      <EmptyState
        title="This area is for admins"
        description="Your account doesn't have access to the admin area. If something on the site needs attention, use Report on it, or send an issue report."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/">Back home</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/report-issue">Report an issue</Link>
            </Button>
          </div>
        }
      />
    );
  }

  return (
    <div className="-mx-4 -mt-4 flex flex-col md:-mx-6 md:-mt-6 md:flex-row lg:-mx-8 lg:-mt-8">
      <AdminSidebar />
      <div className="min-w-0 flex-1 p-4 md:p-6 lg:p-8">{children}</div>
    </div>
  );
}
