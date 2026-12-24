// src/components/layouts/pages/admin/AdminDashboard.tsx
//
// Admin > Dashboard (GET /admin/dashboard): first what needs someone, then the numbers,
// the site switches and the latest moderation. Refreshes every minute.
"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage } from "@/lib/api/client";
import {
  actionTargetHref,
  describeAction,
  formatRole,
  useAdminDashboard,
  type AdminDashboard as Dashboard,
} from "@/lib/features/admin/adminQueries";
import { cn, formatLabel } from "@/lib/utils";
import { timeAgo } from "./shared/AdminBits";

type Todo = { label: string; count: number; href: string; urgent?: boolean };

const todos = (d: Dashboard): Todo[] => [
  {
    label: "Security problems reported",
    count: d.needsAttention.openSecurityReports,
    href: "/admin/issues?type=vulnerability",
    urgent: true,
  },
  { label: "Things reported by members", count: d.needsAttention.reportQueue, href: "/admin/reports" },
  {
    label: "Hidden automatically by reports",
    count: d.needsAttention.contentHiddenByReports,
    href: "/admin/reports",
    urgent: true,
  },
  { label: "Appeals waiting", count: d.needsAttention.pendingAppeals, href: "/admin/appeals" },
  {
    label: "Opportunities to review",
    count: d.needsAttention.opportunitiesToReview,
    href: "/admin/opportunities?status=pending",
  },
  {
    label: "Opportunities held by reports",
    count: d.needsAttention.opportunitiesHeldForReports,
    href: "/admin/opportunities?status=held",
  },
  { label: "New bug reports", count: d.needsAttention.newIssueReports, href: "/admin/issues?status=open" },
  {
    label: "Removed content deleted for good within 3 days",
    count: d.needsAttention.removedContentDeletingSoon,
    href: "/admin/posts?state=removed",
  },
];

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="space-y-1 border p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold">{typeof value === "number" ? value.toLocaleString() : value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default function AdminDashboard() {
  const { data: me } = useMe();
  const { data: d, isLoading, isError, error, refetch } = useAdminDashboard();

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-48 w-full" />
        <div className="grid gap-4 md:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      </Page>
    );
  }

  if (isError || !d) {
    return (
      <Page>
        <EmptyState
          title="We couldn't load the dashboard"
          description={getErrorMessage(error)}
          action={
            <Button variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          }
        />
      </Page>
    );
  }

  const open = todos(d).filter((todo) => todo.count > 0);

  return (
    <Page>
      <PageHeader
        title="Admin dashboard"
        description={`Welcome back, ${me?.displayName ?? "admin"}. Updated ${timeAgo(d.generatedAt)}.`}
      />

      {(d.site.maintenanceEnabled || !d.site.registrationsOpen || d.site.announcementLive) && (
        <div className="flex flex-wrap gap-2 text-sm">
          {d.site.maintenanceEnabled && (
            <Link href="/admin/settings" className="border border-destructive/50 bg-destructive/10 px-3 py-1 font-medium text-destructive">
              Maintenance is on
            </Link>
          )}
          {!d.site.registrationsOpen && (
            <Link href="/admin/settings" className="border border-orange-500/50 px-3 py-1 font-medium">
              Sign-ups are closed
            </Link>
          )}
          {d.site.announcementLive && (
            <Link href="/admin/settings" className="border px-3 py-1 font-medium">
              An announcement is showing
            </Link>
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Needs attention</CardTitle>
        </CardHeader>
        <CardContent>
          {open.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing waiting. Everything is handled.</p>
          ) : (
            <ul className="divide-y">
              {open.map((todo) => (
                <li key={todo.label}>
                  <Link
                    href={todo.href}
                    className="flex items-center justify-between gap-4 py-3 text-sm hover:text-primary"
                  >
                    <span className="flex items-center gap-3">
                      <span
                        className={cn(
                          "min-w-8 px-2 py-0.5 text-center font-bold",
                          todo.urgent ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground",
                        )}
                      >
                        {todo.count}
                      </span>
                      {todo.label}
                    </span>
                    <ChevronRight className="h-4 w-4" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Members</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Accounts" value={d.users.total} hint={`${d.users.verified.toLocaleString()} verified`} />
          <Stat label="New this week" value={d.users.newLast7Days} hint={`${d.users.newLast30Days.toLocaleString()} in 30 days`} />
          <Stat label="Active this week" value={d.users.activeLast7Days} />
          <Stat
            label="Suspended or banned"
            value={d.users.suspended + d.users.banned}
            hint={`${d.users.scheduledForDeletion} deleting their account`}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {Object.entries(d.users.byRole)
            .map(([role, count]) => `${formatRole(role)}: ${count}`)
            .join(", ")}
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Content</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Published posts" value={d.posts.published} hint={`${d.posts.newLast7Days} this week, ${d.posts.drafts} drafts`} />
          <Stat label="Comments" value={d.comments.total} hint={`${d.comments.newLast7Days} this week`} />
          <Stat label="Open opportunities" value={d.opportunities.open} hint={`${d.opportunities.pending} waiting for review`} />
          <Stat label="Updates" value={d.updates.total} hint={d.updates.latestVersion ? `Latest: ${d.updates.latestVersion}` : undefined} />
          <Stat
            label="Removed (posts, comments)"
            value={d.posts.removed + d.comments.removed}
            hint={`${d.opportunities.removed} opportunities, ${d.updates.removed} updates`}
          />
          <Stat label="Open reports" value={d.reports.openReports} hint={`on ${d.reports.openTargets} things`} />
          <Stat label="Bug reports open" value={d.issues.open + d.issues.triaged} hint={`${d.issues.openCritical} critical`} />
          <Stat
            label="Appeals decided (30 days)"
            value={d.appeals.approvedLast30Days + d.appeals.rejectedLast30Days}
            hint={`${d.appeals.approvedLast30Days} approved`}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {Object.entries(d.posts.byCategory)
            .map(([category, count]) => `${formatLabel(category)}: ${count}`)
            .join(", ")}
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Engagement</h2>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Likes" value={d.engagement.likes} />
          <Stat label="Saves" value={d.engagement.saves} />
          <Stat label="Shares" value={d.engagement.shares} />
          <Stat label="Views" value={d.engagement.views} />
          <Stat label="Follows" value={d.engagement.follows} />
          <Stat label="Comment likes" value={d.engagement.commentLikes} />
        </div>
      </section>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Latest moderation</CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin/log">Full log</Link>
          </Button>
        </CardHeader>
        <CardContent>
          {d.recentActions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No moderation yet.</p>
          ) : (
            <ul className="divide-y">
              {d.recentActions.map((entry) => {
                const href = actionTargetHref(entry);
                return (
                  <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                    <span>
                      {href ? (
                        <Link href={href} className="hover:text-primary hover:underline">
                          {describeAction(entry)}
                        </Link>
                      ) : (
                        describeAction(entry)
                      )}
                      {entry.reason && <span className="text-muted-foreground"> — {entry.reason}</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">{timeAgo(entry.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
