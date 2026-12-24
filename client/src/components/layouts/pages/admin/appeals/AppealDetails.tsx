// src/components/layouts/pages/admin/appeals/AppealDetails.tsx
//
// Admin > Appeals > one appeal (GET /admin/appeals/:id): the member's message, the
// suspension or ban, and the decision (POST .../approve|reject) with a note the member
// reads by email. Approving lifts the sanction at once. The API says in viewerCan
// whether this admin may decide (not their own decision; admins' appeals: super admins).
"use client";

import React, { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage } from "@/lib/api/client";
import { formatRole, useAdminAppeal, useDecideAppeal } from "@/lib/features/admin/adminQueries";
import { PersonLink, ReasonDialog, formatDateTime, timeAgo } from "../shared/AdminBits";
import { APPEAL_STATUS_WORDS } from "./AppealManagement";

export default function AppealDetails({ id }: { id: string }) {
  const { data: appeal, isLoading, isError, error, refetch } = useAdminAppeal(id);
  const decide = useDecideAppeal();
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  if (isError || !appeal) {
    return (
      <Page width="narrow">
        <EmptyState
          title="We couldn't load this appeal"
          description={getErrorMessage(error)}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => refetch()}>
                Try again
              </Button>
              <Button asChild variant="ghost">
                <Link href="/admin/appeals">All appeals</Link>
              </Button>
            </div>
          }
        />
      </Page>
    );
  }

  const { sanction } = appeal;
  const pending = appeal.status === "pending";

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/admin/appeals", label: "Appeals" }}
        title={`Appeal from @${appeal.user.username}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={pending ? "destructive" : "secondary"}>{APPEAL_STATUS_WORDS[appeal.status]}</Badge>
            Sent {timeAgo(appeal.createdAt)}, {formatRole(appeal.user.role)}, {appeal.user.email}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link href={`/admin/users/${appeal.user.id}`}>Open the member</Link>
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Their message</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-line text-sm">{appeal.message}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            The {sanction.kind === "ban" ? "ban" : "suspension"}
            {!sanction.active && " (already ended)"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="border-l-2 pl-3">{sanction.reason}</p>
          <p className="text-muted-foreground">
            {formatDateTime(sanction.createdAt)}
            {sanction.endsAt ? ` until ${formatDateTime(sanction.endsAt)}` : ", no end date"}, by{" "}
            <PersonLink person={sanction.createdBy} />
          </p>
          <p className="text-muted-foreground">
            {appeal.previousSanctionsCount === 0
              ? "No earlier suspension or ban."
              : `${appeal.previousSanctionsCount} earlier ${appeal.previousSanctionsCount === 1 ? "suspension or ban" : "suspensions or bans"}.`}
          </p>
        </CardContent>
      </Card>

      {pending ? (
        appeal.viewerCan.decide ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDecision("approve")}>Approve and lift it</Button>
            <Button variant="destructive" onClick={() => setDecision("reject")}>
              Turn down
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{appeal.viewerCan.reason ?? "Another admin needs to decide this one."}</p>
        )
      ) : (
        appeal.decidedAt && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Decision</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>
                {APPEAL_STATUS_WORDS[appeal.status]} {formatDateTime(appeal.decidedAt)}
                {appeal.decidedBy && (
                  <>
                    {" "}
                    by <PersonLink person={appeal.decidedBy} />
                  </>
                )}
              </p>
              {appeal.decisionNote && <p className="border-l-2 pl-3">{appeal.decisionNote}</p>}
            </CardContent>
          </Card>
        )
      )}

      <ReasonDialog
        open={decision !== null}
        onOpenChange={(open) => !open && setDecision(null)}
        title={decision === "approve" ? "Approve the appeal" : "Turn down the appeal"}
        description={
          decision === "approve"
            ? "The suspension or ban is lifted now and they can log in. They get an email with your note."
            : "It stays as it is. They get an email with your note and can't appeal this decision again."
        }
        confirmLabel={decision === "approve" ? "Approve" : "Turn down"}
        destructive={decision === "reject"}
        reasonLabel="Note to the member"
        placeholder="They read this in the email."
        onConfirm={async (note) => {
          if (!decision) return;
          await decide.mutateAsync({ appealId: appeal.id, decision, note });
          toast.success(decision === "approve" ? "Approved: they can log in again." : "Appeal turned down.");
        }}
      />
    </Page>
  );
}
