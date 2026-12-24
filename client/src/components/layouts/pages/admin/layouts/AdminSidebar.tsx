// src/components/layouts/pages/admin/layouts/AdminSidebar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAdminDashboard } from "@/lib/features/admin/adminQueries";
import { cn } from "@/lib/utils";

type AdminLink = {
  href: string;
  label: string;
  /** A to-do count from the dashboard, shown as a badge. */
  count?: (needs: NonNullable<ReturnType<typeof useAdminDashboard>["data"]>["needsAttention"]) => number;
};

const navLinks: AdminLink[] = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/reports", label: "Reports", count: (n) => n.reportQueue },
  { href: "/admin/appeals", label: "Appeals", count: (n) => n.pendingAppeals },
  { href: "/admin/issues", label: "Issue reports", count: (n) => n.newIssueReports },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/posts", label: "Posts" },
  { href: "/admin/comments", label: "Comments" },
  {
    href: "/admin/opportunities",
    label: "Opportunities",
    count: (n) => n.opportunitiesToReview + n.opportunitiesHeldForReports,
  },
  { href: "/admin/updates", label: "Updates" },
  { href: "/admin/log", label: "Moderation log" },
  { href: "/admin/settings", label: "Settings" },
];

export default function AdminSidebar() {
  const pathname = usePathname();
  const { data: dashboard } = useAdminDashboard();

  return (
    <nav
      aria-label="Admin"
      className="border-b md:sticky md:top-20 md:h-fit md:w-52 md:shrink-0 md:border-b-0 md:border-r"
    >
      <p className="hidden px-4 pb-2 pt-6 text-sm font-semibold text-foreground md:block">
        Admin
      </p>
      <ul className="flex gap-1 overflow-x-auto px-4 py-2 md:flex-col md:overflow-visible md:pb-6">
        {navLinks.map((link) => {
          const isActive =
            link.href === "/admin" ? pathname === "/admin" : pathname?.startsWith(link.href);
          const count = dashboard && link.count ? link.count(dashboard.needsAttention) : 0;
          return (
            <li key={link.href} className="shrink-0">
              <Link
                href={link.href}
                className={cn(
                  "flex items-center justify-between gap-2 whitespace-nowrap px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                  isActive && "bg-accent font-medium text-foreground",
                )}
              >
                {link.label}
                {count > 0 && (
                  <span className="min-w-5 bg-primary px-1.5 text-center text-xs font-semibold text-primary-foreground">
                    {count > 99 ? "99+" : count}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
