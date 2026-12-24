// src/components/layouts/pages/admin/reports/ReportManagement.tsx
//
// Admin > Reports (GET /admin/reports): one queue for everything members reported
// (posts, comments, profiles, opportunities), grouped by what was reported, most
// reported first. Each group opens a page with every report and the decision.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ADMIN_REPORT_TARGET_TYPES,
  ALL_REPORT_REASONS,
  formatAnyReportReason,
  useReportQueue,
  type AdminReportGroup,
  type AdminReportTarget,
  type AdminReportTargetType,
} from "@/lib/features/admin/adminQueries";
import { ListState, LoadMore, timeAgo } from "../shared/AdminBits";

const ALL = "all";

const TYPE_WORDS: Record<AdminReportTargetType, string> = {
  post: "Post",
  comment: "Comment",
  user: "Profile",
  opportunity: "Opportunity",
};
export const formatTargetType = (type: AdminReportTargetType) => TYPE_WORDS[type];

/** What the reported thing is called in a list. */
export const targetLabel = (target: AdminReportTarget) => {
  if (!target.exists) return "Deleted since";
  if (target.type === "user") return target.owner ? `@${target.owner.username}` : (target.label ?? "Member");
  return target.label ?? "Untitled";
};

export default function ReportManagement() {
  const [targetType, setTargetType] = useState<AdminReportTargetType | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const queue = useReportQueue({ targetType, reason });
  const groups = queue.data?.pages.flatMap((page) => page.reports) ?? [];

  return (
    <Page>
      <PageHeader
        title="Reports"
        description="What members reported, one line per post, comment, profile or opportunity. Three reports from different members hide a post or comment until you decide."
      />
      <div className="flex flex-wrap gap-2">
        <Select
          value={targetType ?? ALL}
          onValueChange={(v) => setTargetType(v === ALL ? null : (v as AdminReportTargetType))}
        >
          <SelectTrigger className="w-44" aria-label="Kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everything</SelectItem>
            {ADMIN_REPORT_TARGET_TYPES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatTargetType(item)}s
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={reason ?? ALL} onValueChange={(v) => setReason(v === ALL ? null : v)}>
          <SelectTrigger className="w-48" aria-label="Reason">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every reason</SelectItem>
            {ALL_REPORT_REASONS.map((item) => (
              <SelectItem key={item} value={item}>
                {formatAnyReportReason(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card>
        <CardContent className="pt-2">
          <ListState
            isLoading={queue.isLoading}
            isError={queue.isError}
            error={queue.error}
            isEmpty={groups.length === 0}
            emptyTitle="No open reports"
            emptyDescription="Nothing is waiting for a decision."
            onRetry={() => queue.refetch()}
          />
          {groups.length > 0 && (
            <ul className="divide-y">
              {groups.map((group) => (
                <ReportGroupRow key={`${group.target.type}:${group.target.id}`} group={group} />
              ))}
            </ul>
          )}
          <LoadMore
            hasNextPage={queue.hasNextPage}
            isFetchingNextPage={queue.isFetchingNextPage}
            isFetchNextPageError={queue.isFetchNextPageError}
            fetchNextPage={queue.fetchNextPage}
          />
        </CardContent>
      </Card>
    </Page>
  );
}

function ReportGroupRow({ group }: { group: AdminReportGroup }) {
  const { target } = group;
  return (
    <li>
      <Link
        href={`/admin/reports/${target.type}/${target.id}`}
        className="flex items-center justify-between gap-4 py-4 hover:text-primary"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{formatTargetType(target.type)}</Badge>
            <span className="truncate font-medium">{targetLabel(target)}</span>
            {target.hiddenByReports && <Badge variant="destructive">Hidden by reports</Badge>}
            {target.removedByModerator && <Badge variant="secondary">Removed</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">
            {group.openReportsCount} open {group.openReportsCount === 1 ? "report" : "reports"} from{" "}
            {group.reportersCount} {group.reportersCount === 1 ? "member" : "members"},{" "}
            {Object.entries(group.reasons)
              .map(([reason, count]) => `${formatAnyReportReason(reason)} ×${count}`)
              .join(", ")}
            , last {timeAgo(group.lastReportedAt)}
          </p>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0" />
      </Link>
    </li>
  );
}
