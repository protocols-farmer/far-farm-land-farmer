// src/components/layouts/pages/opportunities/OpportunityCard.tsx
"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import {
  formatSalary,
  formatWorkMode,
  type OpportunitySummary,
} from "@/lib/features/opportunities/opportunityQueries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatLabel } from "@/lib/utils";
import { CompanyLogo, closingText } from "./OpportunityView";

/** The status as the poster sees it in "My opportunities". */
const statusBadge = (opportunity: OpportunitySummary) => {
  if (opportunity.status === "pending") {
    return (
      <Badge variant="outline" className="border-primary/40 text-primary">
        {opportunity.review?.heldForReports ? "Under review (reported)" : "Waiting for review"}
      </Badge>
    );
  }
  if (opportunity.status === "rejected") {
    return <Badge variant="destructive">Not approved</Badge>;
  }
  if (opportunity.isClosed) {
    return <Badge variant="secondary">Closed</Badge>;
  }
  return null;
};

export default function OpportunityCard({
  opportunity,
  showStatus = false,
}: {
  opportunity: OpportunitySummary;
  /** "My opportunities" and the review queue show the status. */
  showStatus?: boolean;
}) {
  const href = `/opportunities/${opportunity.id}`;
  const meta = [
    formatLabel(opportunity.employmentType),
    formatWorkMode(opportunity.workMode),
    opportunity.location,
  ];
  const tags = opportunity.tags;
  const postedAt = opportunity.publishedAt ?? opportunity.submittedAt;

  return (
    <Card className="flex h-full flex-col gap-3 p-4 transition-colors hover:border-primary/60">
      <div className="flex items-center gap-3">
        <CompanyLogo url={opportunity.companyLogoUrl} companyName={opportunity.companyName} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-sm text-muted-foreground">{opportunity.companyName}</p>
          <h3 className="line-clamp-1 text-lg font-semibold" title={opportunity.title}>
            <Link href={href} className="transition-colors hover:text-primary">
              {opportunity.title}
            </Link>
          </h3>
        </div>
      </div>

      {showStatus && statusBadge(opportunity) && <div>{statusBadge(opportunity)}</div>}

      <p className="text-sm text-muted-foreground">{meta.join(", ")}</p>

      {opportunity.salary && (
        <p className="text-sm font-medium text-primary">{formatSalary(opportunity.salary)}</p>
      )}

      <p className="line-clamp-2 text-sm text-muted-foreground">{opportunity.summary}</p>

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.slice(0, 3).map((tag) => (
            <Badge key={tag} variant="secondary" className="text-xs">
              #{tag}
            </Badge>
          ))}
          {tags.length > 3 && (
            <span className="text-xs text-muted-foreground">+{tags.length - 3}</span>
          )}
        </div>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3">
        <div className="min-w-0 text-xs text-muted-foreground">
          <p>
            {opportunity.publishedAt ? "Posted" : "Sent"}{" "}
            {formatDistanceToNow(new Date(postedAt), { addSuffix: true })}
          </p>
          <p className={opportunity.isClosed ? "" : "font-medium text-foreground/80"}>
            {closingText(opportunity.closesAt, opportunity.isClosed)}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href={href}>View details</Link>
        </Button>
      </div>
    </Card>
  );
}
