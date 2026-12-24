// src/components/layouts/pages/updates/CreateUpdates.tsx
"use client";

import Link from "next/link";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/features/auth/authQueries";
import { ROLES_THAT_POST_UPDATES } from "@/lib/features/updates/updateQueries";
import UpdateForm from "./UpdateForm";

export default function CreateUpdatePage() {
  const { data: me, isLoading } = useMe();

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-125 w-full" />
      </Page>
    );
  }

  if (!me || !ROLES_THAT_POST_UPDATES.includes(me.role) || !me.emailVerified) {
    let description = "Only content creators and admins can post updates.";
    if (!me) description = "Log in to continue.";
    else if (ROLES_THAT_POST_UPDATES.includes(me.role)) description = "Verify your email to publish updates.";
    return (
      <Page width="narrow">
        <EmptyState
          title="You can't post updates"
          description={description}
          action={
            <Button asChild variant="outline">
              <Link href={me ? "/updates" : "/login"}>{me ? "Back to updates" : "Log in"}</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/updates", label: "All updates" }}
        title="New update"
        description="Post an update for app changes, marketing, or community news."
      />
      <UpdateForm />
    </Page>
  );
}
