// src/components/layouts/pages/admin/reports/ReportDetails.tsx
//
// Admin > Reports > one reported thing (GET /admin/reports/:type/:id): every report
// about it (open and closed), and the decision (POST .../resolve), with a note:
//   dismiss  nothing wrong: open reports closed, anything they hid comes back;
//   remove   posts, comments, opportunities: removed, the author is told the note;
//   resolve  you acted another way (e.g. suspended the member). Not while hidden.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/api/client";
import {
  ADMIN_REPORT_TARGET_TYPES,
  formatAnyReportReason,
  useReportDetail,
  useResolveReports,
  type AdminReportDecision,
  type AdminReportTarget,
  type AdminReportTargetType,
} from "@/lib/features/admin/adminQueries";
import { PersonLink, ReasonDialog, formatDateTime, timeAgo } from "../shared/AdminBits";
import { formatTargetType, targetLabel } from "./ReportManagement";

const targetHref = (target: AdminReportTarget): string | null => {
  if (!target.exists) return null;
  if (target.type === "post") return `/posts/${target.id}`;
  if (target.type === "comment") return target.post ? `/posts/${target.post.id}` : null;
  if (target.type === "user") return `/admin/users/${target.id}`;
  return `/opportunities/${target.id}`;
};

const DECISIONS: Record<
  AdminReportDecision,
  { button: string; title: string; description: string; done: string; destructive?: boolean }
> = {
  dismiss: {
    button: "Dismiss reports",
    title: "Nothing wrong: dismiss the reports",
    description: "The open reports are closed. If they hid it, it shows again.",
    done: "Reports dismissed.",
  },
  remove: {
    button: "Remove it",
    title: "Remove it and close the reports",
    description:
      "It disappears for everyone and the author is emailed your note as the reason. It can be put back for 30 days.",
    done: "Removed. The reports are closed.",
    destructive: true,
  },
  resolve: {
    button: "Mark handled",
    title: "Mark the reports handled",
    description:
      "You acted another way (for example suspended the member). The open reports are closed and it stays as it is.",
    done: "Reports marked handled.",
  },
};

export default function ReportDetails({ type, id }: { type: string; id: string }) {
  const validType = ADMIN_REPORT_TARGET_TYPES.includes(type as AdminReportTargetType)
    ? (type as AdminReportTargetType)
    : null;
  const router = useRouter();
  const { data, isLoading, isError, error, refetch } = useReportDetail(validType ? { type: validType, id } : null);
  const resolve = useResolveReports();
  const [decision, setDecision] = useState<AdminReportDecision | null>(null);

  if (!validType) {
    return (
      <Page>
        <EmptyState title="That report link isn't valid" action={<Button asChild variant="outline"><Link href="/admin/reports">All reports</Link></Button>} />
      </Page>
    );
  }

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  if (isError || !data) {
    return (
      <Page>
        <EmptyState
          title="We couldn't load these reports"
          description={getErrorMessage(error)}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => refetch()}>
                Try again
              </Button>
              <Button asChild variant="ghost">
                <Link href="/admin/reports">All reports</Link>
              </Button>
            </div>
          }
        />
      </Page>
    );
  }

  const { target } = data;
  const href = targetHref(target);
  const hasOpen = data.openReportsCount > 0;
  const canRemove = target.type !== "user" && target.exists && !target.removedByModerator;
  const canResolve = !target.hiddenByReports;
  const current = decision ? DECISIONS[decision] : null;

  return (
    <Page>
      <PageHeader
        back={{ href: "/admin/reports", label: "Reports" }}
        eyebrow={formatTargetType(target.type)}
        title={targetLabel(target)}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {target.owner && target.type !== "user" && (
              <>
                by <PersonLink person={target.owner} />
              </>
            )}
            {target.post && (
              <>
                on{" "}
                <Link href={`/posts/${target.post.id}`} className="hover:underline">
                  {target.post.title}
                </Link>
              </>
            )}
            {target.hiddenByReports && <Badge variant="destructive">Hidden by reports</Badge>}
            {target.removedByModerator && <Badge variant="secondary">Removed by a moderator</Badge>}
            {target.userStatus && target.userStatus !== "active" && (
              <Badge variant="outline">{target.userStatus.replace("_", " ")}</Badge>
            )}
          </span>
        }
        actions={
          href && (
            <Button asChild variant="outline">
              <Link href={href}>{target.type === "user" ? "Open the member" : "Open it"}</Link>
            </Button>
          )
        }
      />

      {hasOpen ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Decide ({data.openReportsCount} open {data.openReportsCount === 1 ? "report" : "reports"})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {target.type === "user" && (
              <p className="text-sm text-muted-foreground">
                To act on a member, suspend or ban them on <Link href={`/admin/users/${target.id}`} className="underline">their page</Link>, then mark the reports handled.
              </p>
            )}
            {target.hiddenByReports && (
              <p className="text-sm text-muted-foreground">
                The reports hide it right now: dismiss them to show it again, or remove it.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setDecision("dismiss")}>
                {DECISIONS.dismiss.button}
              </Button>
              {canRemove && (
                <Button variant="destructive" onClick={() => setDecision("remove")}>
                  {DECISIONS.remove.button}
                </Button>
              )}
              {canResolve && (
                <Button onClick={() => setDecision("resolve")}>{DECISIONS.resolve.button}</Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">No open reports: every report here was handled.</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Every report</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {data.reports.map((report) => (
              <li key={report.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{formatAnyReportReason(report.reason)}</span>
                  <Badge variant={report.status === "open" ? "destructive" : "secondary"}>{report.status}</Badge>
                  <span className="text-muted-foreground">
                    by <PersonLink person={report.reporter} />, {timeAgo(report.createdAt)}
                  </span>
                </div>
                {report.details && <p className="whitespace-pre-line border-l-2 pl-3">{report.details}</p>}
                {report.resolvedAt && (
                  <p className="text-xs text-muted-foreground">
                    Closed {formatDateTime(report.resolvedAt)} by <PersonLink person={report.resolvedBy} />
                    {report.resolutionNote && `: ${report.resolutionNote}`}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {current && decision && (
        <ReasonDialog
          open
          onOpenChange={(open) => !open && setDecision(null)}
          title={current.title}
          description={current.description}
          confirmLabel={current.button}
          destructive={current.destructive}
          reasonLabel="Note"
          placeholder={
            decision === "remove"
              ? "Why it is removed. The author reads this."
              : "What you found. Kept in the moderation log."
          }
          onConfirm={async (note) => {
            await resolve.mutateAsync({ type: validType, id, decision, note });
            toast.success(current.done);
            router.push("/admin/reports");
          }}
        />
      )}
    </Page>
  );
}
