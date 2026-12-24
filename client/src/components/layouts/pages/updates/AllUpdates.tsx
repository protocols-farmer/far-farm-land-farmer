//src/components/pages/updates/AllUpdates.tsx
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import {
  ROLES_THAT_POST_UPDATES,
  UPDATE_CATEGORIES,
  useUpdateList,
  type AppUpdate,
  type UpdateCategory,
} from "@/lib/features/updates/updateQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import UpdateCard from "./UpdateCard";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { cn, formatLabel } from "@/lib/utils";

export default function AllUpdatesPage() {
  const { data: me } = useMe();
  const [category, setCategory] = useState<UpdateCategory | null>(null);
  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useUpdateList(category);

  const updates: AppUpdate[] = [];
  const seenIds = new Set<string>();
  for (const page of data?.pages ?? []) {
    for (const update of page.updates) {
      if (seenIds.has(update.id)) continue;
      seenIds.add(update.id);
      updates.push(update);
    }
  }

  const sentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (hasNextPage && !isFetchingNextPage) fetchNextPage();
    },
    enabled: hasNextPage && !isFetchNextPageError,
  });

  const canCreate = !!me && ROLES_THAT_POST_UPDATES.includes(me.role);
  const isVerified = me?.emailVerified ?? false;

  const handleCreateClick = (event: React.MouseEvent) => {
    if (!isVerified) {
      event.preventDefault();
      toast.error("Verify your email to publish updates.", { id: "update-verify-gate" });
    }
  };

  return (
    <Page>
      <PageHeader
        title="Latest updates"
        description="What's new on Far Farm Land."
        actions={
          canCreate && (
            <Button asChild className={cn(!isVerified && "cursor-not-allowed opacity-50")}>
              <Link href="/updates/create" onClick={handleCreateClick}>
                {isVerified ? "New update" : "Verify email to post"}
              </Link>
            </Button>
          )
        }
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Category">
        {([null, ...UPDATE_CATEGORIES] as const).map((item) => (
          <Button
            key={item ?? "all"}
            size="sm"
            variant={category === item ? "default" : "outline"}
            aria-pressed={category === item}
            onClick={() => setCategory(item)}
            className="text-xs font-bold"
          >
            {item === null ? "All" : formatLabel(item)}
          </Button>
        ))}
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, index) => (
            <div key={index} className="space-y-6 border bg-card/50 p-8">
              <Skeleton className="h-6 w-20" />
              <Skeleton className="h-8 w-full" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
              </div>
            </div>
          ))}
        </div>
      )}

      {isError && updates.length === 0 && (
        <EmptyState
          title="Couldn't load updates"
          description="Check your connection and try again."
          action={
            <Button variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          }
        />
      )}

      {!isLoading && updates.length > 0 && (
        <>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {updates.map((update) => (
              <UpdateCard key={update.id} update={update} />
            ))}
          </div>
          <div ref={sentinelRef} className="flex min-h-16 items-center justify-center py-6">
            {isFetchingNextPage && <Loader2 className="h-6 w-6 animate-spin text-primary" />}
            {isFetchNextPageError && (
              <Button variant="outline" size="sm" onClick={() => fetchNextPage()} className="text-xs font-bold">
                Couldn&apos;t load more. Try again
              </Button>
            )}
          </div>
        </>
      )}

      {!isLoading && !isError && updates.length === 0 && (
        <EmptyState
          title={category ? `No ${formatLabel(category).toLowerCase()} updates yet` : "No updates yet"}
          description="Check back soon."
        />
      )}
    </Page>
  );
}
