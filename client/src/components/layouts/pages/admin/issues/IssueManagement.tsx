// src/components/layouts/pages/admin/issues/IssueManagement.tsx
//
// Admin > Issue reports (GET /admin/issue-reports): bugs and security problems members
// sent, newest first, filtered by status, type and severity. ?status= and ?type= in the
// URL preselect the filters (links from the dashboard).
"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Paperclip, Search } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDebounce } from "@/hooks/useDebounce";
import { ADMIN_LIMITS } from "@/lib/features/admin/adminQueries";
import {
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  ISSUE_TYPES,
  formatIssueSeverity,
  formatIssueStatus,
  formatIssueType,
  useAdminIssueReports,
  type IssueSeverity,
  type IssueStatus,
  type IssueType,
} from "@/lib/features/issues/issueQueries";
import { ListState, LoadMore, timeAgo } from "../shared/AdminBits";

const ALL = "all";

export const severityVariant = (severity: IssueSeverity) =>
  severity === "critical" || severity === "high" ? "destructive" : severity === "medium" ? "secondary" : "outline";

export default function IssueManagement() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <IssueManagementInner />
    </Suspense>
  );
}

function IssueManagementInner() {
  const params = useSearchParams();
  const initialStatus = params.get("status");
  const initialType = params.get("type");
  const [search, setSearch] = useState("");
  const q = useDebounce(search, 350);
  const [status, setStatus] = useState<IssueStatus | null>(
    ISSUE_STATUSES.includes(initialStatus as IssueStatus) ? (initialStatus as IssueStatus) : null,
  );
  const [type, setType] = useState<IssueType | null>(
    ISSUE_TYPES.includes(initialType as IssueType) ? (initialType as IssueType) : null,
  );
  const [severity, setSeverity] = useState<IssueSeverity | null>(null);

  const list = useAdminIssueReports({ status, type, severity, q });
  const reports = list.data?.pages.flatMap((page) => page.reports) ?? [];

  return (
    <Page>
      <PageHeader
        title="Issue reports"
        description="Bugs and security problems members sent. Marking one fixed or closed emails the reporter, with your reply if you write one. Internal notes stay with the team."
      />
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            maxLength={ADMIN_LIMITS.searchMax}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title, description or reporter"
            className="pl-9"
            aria-label="Search issue reports"
          />
        </div>
        <Select value={status ?? ALL} onValueChange={(v) => setStatus(v === ALL ? null : (v as IssueStatus))}>
          <SelectTrigger className="w-44" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every status</SelectItem>
            {ISSUE_STATUSES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatIssueStatus(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type ?? ALL} onValueChange={(v) => setType(v === ALL ? null : (v as IssueType))}>
          <SelectTrigger className="w-44" aria-label="Type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Bugs and security</SelectItem>
            {ISSUE_TYPES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatIssueType(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={severity ?? ALL} onValueChange={(v) => setSeverity(v === ALL ? null : (v as IssueSeverity))}>
          <SelectTrigger className="w-40" aria-label="Severity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any severity</SelectItem>
            {ISSUE_SEVERITIES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatIssueSeverity(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card>
        <CardContent className="pt-2">
          <ListState
            isLoading={list.isLoading}
            isError={list.isError}
            error={list.error}
            isEmpty={reports.length === 0}
            emptyTitle="No issue reports"
            emptyDescription="Nothing matches these filters."
            onRetry={() => list.refetch()}
          />
          {reports.length > 0 && (
            <ul className="divide-y">
              {reports.map((report) => (
                <li key={report.id}>
                  <Link
                    href={`/admin/issues/${report.id}`}
                    className="flex items-center justify-between gap-4 py-4 hover:text-primary"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {report.type === "vulnerability" && <Badge variant="destructive">Security</Badge>}
                        <span className="truncate font-medium">{report.title}</span>
                      </div>
                      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant={severityVariant(report.severity)}>{formatIssueSeverity(report.severity)}</Badge>
                        <Badge variant="outline">{formatIssueStatus(report.status)}</Badge>
                        {report.reporter ? `@${report.reporter.username}` : "Deleted user"}, {timeAgo(report.createdAt)}
                        {report.attachmentsCount > 0 && (
                          <span className="flex items-center gap-1">
                            <Paperclip className="h-3 w-3" /> {report.attachmentsCount}
                          </span>
                        )}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <LoadMore
            hasNextPage={list.hasNextPage}
            isFetchingNextPage={list.isFetchingNextPage}
            isFetchNextPageError={list.isFetchNextPageError}
            fetchNextPage={list.fetchNextPage}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
