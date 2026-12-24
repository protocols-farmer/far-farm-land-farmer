//src/components/pages/opportunities/OpportunityFilterPage.tsx
//
// The opportunities list: search, filters, tags and infinite scroll. Three views:
//   * Open: published opportunities still taking applications (everyone);
//   * Mine: everything the logged-in member posted, whatever its status;
//   * To review: the review queue (reviewers only), oldest first.
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useState, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  EMPLOYMENT_TYPES,
  ROLES_THAT_REVIEW,
  WORK_MODES,
  formatWorkMode,
  useOpportunityList,
  useOpportunityTags,
  type EmploymentType,
  type OpportunityScope,
  type OpportunitySort,
  type OpportunitySummary,
  type WorkMode,
} from "@/lib/features/opportunities/opportunityQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import OpportunityCard from "./OpportunityCard";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Search, X, Loader2 } from "lucide-react";
import { useDebounce } from "@/hooks/useDebounce";
import { useIntersectionObserver } from "@/hooks/useIntersectionObserver";
import { cn, formatLabel } from "@/lib/utils";

const OpportunitySkeleton = () => (
  <div className="space-y-4 border bg-card/50 p-4">
    <div className="flex items-center gap-3">
      <Skeleton className="h-12 w-12" />
      <div className="space-y-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-5 w-44" />
      </div>
    </div>
    <Skeleton className="h-4 w-3/4" />
    <Skeleton className="h-10 w-full" />
    <div className="flex gap-2">
      <Skeleton className="h-6 w-16" />
      <Skeleton className="h-6 w-16" />
    </div>
  </div>
);

const numberFormat = new Intl.NumberFormat("en-US");

const isEmploymentType = (value: string | null): value is EmploymentType =>
  EMPLOYMENT_TYPES.some((type) => type === value);
const isWorkMode = (value: string | null): value is WorkMode =>
  WORK_MODES.some((mode) => mode === value);
const isScope = (value: string | null): value is OpportunityScope =>
  value === "all" || value === "mine" || value === "review";

export default function OpportunityFilterPage({
  title,
  subtitle,
  searchPlaceholder,
  actions,
}: {
  title: string;
  subtitle: string;
  searchPlaceholder: string;
  actions?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: me } = useMe();
  const isReviewer = !!me && ROLES_THAT_REVIEW.includes(me.role);

  const [scope, setScope] = useState<OpportunityScope>(() => {
    const fromUrl = searchParams.get("scope");
    return isScope(fromUrl) ? fromUrl : "all";
  });
  const [searchTerm, setSearchTerm] = useState(searchParams.get("q") || "");
  const [employmentType, setEmploymentType] = useState<EmploymentType | null>(() => {
    const fromUrl = searchParams.get("type");
    return isEmploymentType(fromUrl) ? fromUrl : null;
  });
  const [workMode, setWorkMode] = useState<WorkMode | null>(() => {
    const fromUrl = searchParams.get("mode");
    return isWorkMode(fromUrl) ? fromUrl : null;
  });
  const [sort, setSort] = useState<OpportunitySort>(() =>
    searchParams.get("sort") === "closing-soon" ? "closing-soon" : "newest",
  );
  const [selectedTags, setSelectedTags] = useState<Set<string>>(
    () => new Set(searchParams.get("tags")?.split(",").filter(Boolean) || []),
  );

  const debouncedSearchTerm = useDebounce(searchTerm, 400);

  // A view the visitor can't open (logged out, not a reviewer) falls back to "Open".
  let effectiveScope: OpportunityScope = scope;
  if (scope === "mine" && !me) effectiveScope = "all";
  if (scope === "review" && !isReviewer) effectiveScope = "all";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (scope !== "all") params.set("scope", scope);
    else params.delete("scope");
    if (debouncedSearchTerm) params.set("q", debouncedSearchTerm);
    else params.delete("q");
    if (employmentType) params.set("type", employmentType);
    else params.delete("type");
    if (workMode) params.set("mode", workMode);
    else params.delete("mode");
    if (sort !== "newest") params.set("sort", sort);
    else params.delete("sort");
    if (selectedTags.size > 0) params.set("tags", Array.from(selectedTags).join(","));
    else params.delete("tags");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [scope, debouncedSearchTerm, employmentType, workMode, sort, selectedTags, pathname, router]);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useOpportunityList({
    scope: effectiveScope,
    sort,
    q: debouncedSearchTerm,
    employmentType,
    workMode,
    tags: Array.from(selectedTags).sort(),
  });

  const { data: tagCounts } = useOpportunityTags();

  const opportunities: OpportunitySummary[] = [];
  const seenIds = new Set<string>();
  for (const page of data?.pages ?? []) {
    for (const opportunity of page.opportunities) {
      if (seenIds.has(opportunity.id)) continue;
      seenIds.add(opportunity.id);
      opportunities.push(opportunity);
    }
  }

  const tagOpportunityCounts = new Map(
    (tagCounts ?? []).map((tag) => [tag.name, tag.opportunitiesCount]),
  );
  const availableTags = Array.from(
    new Set([...selectedTags, ...(tagCounts ?? []).map((tag) => tag.name)]),
  );

  const sentinelRef = useIntersectionObserver({
    onIntersect: () => {
      if (hasNextPage && !isFetchingNextPage) fetchNextPage();
    },
    enabled: hasNextPage && !isFetchNextPageError,
  });

  const handleTagClick = (tag: string) => {
    setSelectedTags((previous) => {
      const next = new Set(previous);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const clearFilters = () => {
    setSearchTerm("");
    setEmploymentType(null);
    setWorkMode(null);
    setSort("newest");
    setSelectedTags(new Set());
  };

  const hasActiveFilters =
    searchTerm !== "" ||
    employmentType !== null ||
    workMode !== null ||
    sort !== "newest" ||
    selectedTags.size > 0;

  const noun = opportunities.length === 1 ? "opportunity" : "opportunities";
  const showingText = hasNextPage
    ? `Showing ${opportunities.length} ${noun} (scroll for more)`
    : opportunities.length === 0
      ? "No opportunities"
      : `Showing ${numberFormat.format(opportunities.length)} ${noun}`;

  let emptyTitle = "No open opportunities right now";
  let emptyText = "Check back soon, or post one yourself.";
  if (hasActiveFilters) {
    emptyTitle = debouncedSearchTerm.trim()
      ? `Nothing matches "${debouncedSearchTerm.trim()}"`
      : "Nothing matches these filters";
    emptyText = "Try fewer words or remove some filters.";
  } else if (effectiveScope === "mine") {
    emptyTitle = "You haven't posted any opportunities yet";
    emptyText = "Opportunities you post show here, with their review status.";
  } else if (effectiveScope === "review") {
    emptyTitle = "Nothing to review";
    emptyText = "New submissions and reported opportunities show up here.";
  }

  return (
    <Page>
      <PageHeader title={title} description={subtitle} actions={actions} />

      {me && (
        <Tabs value={effectiveScope} onValueChange={(value) => isScope(value) && setScope(value)}>
          <TabsList>
            <TabsTrigger value="all" className="font-bold">
              Open
            </TabsTrigger>
            <TabsTrigger value="mine" className="font-bold">
              Mine
            </TabsTrigger>
            {isReviewer && (
              <TabsTrigger value="review" className="font-bold">
                To review
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      )}

      <Card className="border bg-card p-4 md:p-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 md:flex-row">
            <div className="relative grow">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/50" />
              <Input
                placeholder={searchPlaceholder}
                className="h-11 border bg-background/50 pl-9 text-sm"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 hover:bg-transparent"
                  onClick={() => setSearchTerm("")}
                >
                  <X className="h-3 w-3 text-muted-foreground" />
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 md:flex">
              <Select
                value={employmentType ?? "ALL"}
                onValueChange={(value) => setEmploymentType(isEmploymentType(value) ? value : null)}
              >
                <SelectTrigger className="h-11 border-border/40 bg-background/50 text-xs font-bold md:w-37">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL" className="text-xs font-medium">
                    All types
                  </SelectItem>
                  {EMPLOYMENT_TYPES.map((type) => (
                    <SelectItem key={type} value={type} className="text-xs font-medium">
                      {formatLabel(type)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={workMode ?? "ALL"}
                onValueChange={(value) => setWorkMode(isWorkMode(value) ? value : null)}
              >
                <SelectTrigger className="h-11 border-border/40 bg-background/50 text-xs font-bold md:w-37">
                  <SelectValue placeholder="Where" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL" className="text-xs font-medium">
                    Anywhere
                  </SelectItem>
                  {WORK_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode} className="text-xs font-medium">
                      {formatWorkMode(mode)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {effectiveScope === "all" && (
                <Select
                  value={sort}
                  onValueChange={(value) => setSort(value === "closing-soon" ? "closing-soon" : "newest")}
                >
                  <SelectTrigger className="col-span-2 h-11 border-border/40 bg-background/50 text-xs font-bold md:col-span-1 md:w-37">
                    <SelectValue placeholder="Sort" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="newest" className="text-xs font-medium">
                      Newest first
                    </SelectItem>
                    <SelectItem value="closing-soon" className="text-xs font-medium">
                      Closing soon
                    </SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          {availableTags.length > 0 && (
            <div className="flex flex-col gap-4 border-t border-border/40 pt-4 sm:flex-row sm:items-start">
              <h3 className="shrink-0 text-xs font-bold text-muted-foreground/60">Popular tags</h3>
              <div
                className={cn(
                  "max-h-19 overflow-y-auto pr-1",
                  "scrollbar-thin scrollbar-thumb-primary/20 scrollbar-track-transparent hover:scrollbar-thumb-primary/40",
                )}
                style={{ scrollbarWidth: "thin" }}
              >
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {availableTags.map((tag) => (
                    <Button
                      key={tag}
                      variant={selectedTags.has(tag) ? "default" : "outline"}
                      size="sm"
                      onClick={() => handleTagClick(tag)}
                      className="h-8 border-border/40 px-4 text-xs font-bold"
                    >
                      #{tag}
                      {tagOpportunityCounts.has(tag) && (
                        <span
                          className={cn(
                            "font-medium",
                            selectedTags.has(tag) ? "text-primary-foreground/70" : "text-muted-foreground",
                          )}
                        >
                          {numberFormat.format(tagOpportunityCounts.get(tag) ?? 0)}
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      <div>
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-bold text-muted-foreground/60">
            {isFetching && !isFetchingNextPage ? "Fetching opportunities..." : showingText}
          </p>
          {hasActiveFilters && (
            <Button
              variant="link"
              size="sm"
              onClick={clearFilters}
              className="h-auto p-0 text-xs font-bold text-primary decoration-primary/30"
            >
              Reset filters
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <OpportunitySkeleton key={index} />
            ))}
          </div>
        ) : isError && opportunities.length === 0 ? (
          <div className="flex flex-col items-center justify-center border border-dashed bg-muted/20 p-12">
            <h3 className="mt-4 font-bold">Connection error</h3>
            <p className="mt-1 text-xs font-medium text-muted-foreground">
              We couldn&apos;t load the opportunities.
            </p>
            <Button onClick={() => refetch()} variant="outline" size="sm" className="mt-4 text-xs font-bold">
              Retry
            </Button>
          </div>
        ) : opportunities.length > 0 ? (
          <>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {opportunities.map((opportunity) => (
                <OpportunityCard
                  key={opportunity.id}
                  opportunity={opportunity}
                  showStatus={effectiveScope !== "all"}
                />
              ))}
            </div>

            <div ref={sentinelRef} className="flex min-h-25 flex-col items-center justify-center py-10">
              {isFetchingNextPage && (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <span className="text-xs font-bold text-muted-foreground/60">Loading more...</span>
                </div>
              )}
              {isFetchNextPageError && (
                <div className="flex flex-col items-center gap-3">
                  <span className="text-xs font-bold text-destructive/80">
                    Failed to load more opportunities
                  </span>
                  <Button onClick={() => fetchNextPage()} variant="outline" size="sm" className="text-xs font-bold">
                    Try again
                  </Button>
                </div>
              )}
              {!hasNextPage && (
                <div className="flex w-full items-center gap-4">
                  <div className="h-px flex-1 bg-border/30" />
                  <span className="text-xs font-bold text-muted-foreground/60">That&apos;s all for now</span>
                  <div className="h-px flex-1 bg-border/30" />
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center border border-dashed bg-muted/10 p-16 text-center">
            <h3 className="text-lg font-bold">{emptyTitle}</h3>
            <p className="text-sm font-medium text-muted-foreground">{emptyText}</p>
            {hasActiveFilters && (
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-4 text-xs font-bold">
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
