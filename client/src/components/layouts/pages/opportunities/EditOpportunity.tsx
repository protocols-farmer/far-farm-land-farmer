//src/components/pages/opportunities/EditOpportunity.tsx
"use client";

import Link from "next/link";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/features/auth/authQueries";
import { useOpportunity } from "@/lib/features/opportunities/opportunityQueries";
import OpportunityForm from "./OpportunityForm";

export default function EditOpportunityPage({ opportunityId }: { opportunityId: string }) {
  const { data: me, isLoading: meLoading } = useMe();
  const { data: opportunity, isLoading, isError } = useOpportunity(opportunityId);

  if (meLoading || isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-150 w-full" />
      </Page>
    );
  }

  if (isError || !opportunity || !me || !opportunity.viewer?.canEdit) {
    return (
      <Page width="narrow">
        <EmptyState
          title={!me ? "Please log in" : "You can't edit this opportunity"}
          description={
            !me
              ? "Log in to edit your opportunities."
              : "Only its poster can edit it, or it no longer exists."
          }
          action={
            <Button asChild variant="outline">
              <Link href={!me ? "/login" : "/opportunities"}>
                {!me ? "Log in" : "Back to opportunities"}
              </Link>
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: `/opportunities/${opportunity.id}`, label: "Back to the opportunity" }}
        title="Edit opportunity"
        description={opportunity.title}
      />
      {/* Keyed by the version, so the form starts from the saved values after a save. */}
      <OpportunityForm key={opportunity.updatedAt} existing={opportunity} />
    </Page>
  );
}
