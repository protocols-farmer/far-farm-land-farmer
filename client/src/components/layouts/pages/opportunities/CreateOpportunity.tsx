//src/components/pages/opportunities/CreateOpportunity.tsx
"use client";

import Link from "next/link";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/features/auth/authQueries";
import OpportunityForm from "./OpportunityForm";

export default function CreateOpportunityPage() {
  const { data: me, isLoading } = useMe();

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-150 w-full" />
      </Page>
    );
  }

  if (!me) {
    return (
      <Page width="narrow">
        <EmptyState
          title="Please log in"
          description="Log in to post an opportunity."
          action={
            <Button asChild>
              <Link href="/login">Log in</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  if (!me.emailVerified) {
    return (
      <Page width="narrow">
        <EmptyState
          title="Verify your email first"
          description="Opportunities can be posted once your email address is verified."
          action={
            <Button asChild variant="outline">
              <Link href="/opportunities">Back to opportunities</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/opportunities", label: "All opportunities" }}
        title="Post an opportunity"
        description="A job, internship, seasonal work or a gig: share it with the community."
      />
      <OpportunityForm />
    </Page>
  );
}
