// src/components/layouts/pages/updates/EditUpdate.tsx
"use client";

import Link from "next/link";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppUpdate } from "@/lib/features/updates/updateQueries";
import UpdateForm from "./UpdateForm";

export default function EditUpdatePage({ updateId }: { updateId: string }) {
  const { data: update, isLoading, isError } = useAppUpdate(updateId);

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-125 w-full" />
      </Page>
    );
  }

  if (isError || !update || !update.viewer?.canEdit) {
    return (
      <Page width="narrow">
        <EmptyState
          title="You can't edit this update"
          description="Only its author or an admin can edit it, or it no longer exists."
          action={
            <Button asChild variant="outline">
              <Link href="/updates">Back to updates</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: `/updates/${update.id}`, label: "Back to the update" }}
        title="Edit update"
        description={update.title}
      />
      <UpdateForm key={update.editedAt ?? update.publishedAt} existingUpdate={update} />
    </Page>
  );
}
