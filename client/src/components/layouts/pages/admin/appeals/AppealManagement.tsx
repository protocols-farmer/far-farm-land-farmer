// src/components/layouts/pages/admin/appeals/AppealManagement.tsx
//
// Admin > Appeals (GET /admin/appeals): appeals against suspensions and bans, by status
// (waiting first). Each opens a page with the decision.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  APPEAL_STATUSES,
  useAdminAppeals,
  type AppealStatus,
} from "@/lib/features/admin/adminQueries";
import { ListState, LoadMore, timeAgo } from "../shared/AdminBits";

export const APPEAL_STATUS_WORDS: Record<AppealStatus, string> = {
  pending: "Waiting",
  approved: "Approved",
  rejected: "Turned down",
  closed: "Closed",
};

export default function AppealManagement() {
  const [status, setStatus] = useState<AppealStatus>("pending");
  const list = useAdminAppeals(status);
  const appeals = list.data?.pages.flatMap((page) => page.appeals) ?? [];

  return (
    <Page>
      <PageHeader
        title="Appeals"
        description="Members ask to change a suspension or ban. Approving lifts it at once; either way they get an email with your note. An appeal closes by itself when the suspension ends or is lifted."
      />
      <Tabs value={status} onValueChange={(value) => setStatus(value as AppealStatus)}>
        <TabsList>
          {APPEAL_STATUSES.map((item) => (
            <TabsTrigger key={item} value={item}>
              {APPEAL_STATUS_WORDS[item]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Card>
        <CardContent className="pt-2">
          <ListState
            isLoading={list.isLoading}
            isError={list.isError}
            error={list.error}
            isEmpty={appeals.length === 0}
            emptyTitle={status === "pending" ? "No appeals waiting" : "No appeals here"}
            onRetry={() => list.refetch()}
          />
          {appeals.length > 0 && (
            <ul className="divide-y">
              {appeals.map((appeal) => (
                <li key={appeal.id}>
                  <Link
                    href={`/admin/appeals/${appeal.id}`}
                    className="flex items-center justify-between gap-4 py-4 hover:text-primary"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">@{appeal.user.username}</span>
                        <Badge variant={appeal.sanction.kind === "ban" ? "destructive" : "outline"}>
                          {appeal.sanction.kind === "ban" ? "Ban" : "Suspension"}
                        </Badge>
                        {!appeal.sanction.active && <Badge variant="secondary">Already ended</Badge>}
                      </div>
                      <p className="line-clamp-2 text-sm text-muted-foreground">{appeal.message}</p>
                      <p className="text-xs text-muted-foreground">
                        Sent {timeAgo(appeal.createdAt)}
                        {appeal.decidedAt && `, decided ${timeAgo(appeal.decidedAt)}`}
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
