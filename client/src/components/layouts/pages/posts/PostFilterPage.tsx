//src/components/pages/posts/PostFilterPage.tsx
"use client";

import { Page, PageHeader } from "@/components/shared/Page";
import React, { useState, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  POST_CATEGORIES,
  usePostList,
  usePostTags,
  type PostCategory,
  type PostScope,
  type PostSort,
  type PostSummary,
  type TagMode,
} from "@/lib/features/posts/postQueries";
import PostCard from "./PostCard";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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

interface PostFilterPageProps {
  category?: PostCategory;
  authorId?: string;
  /** liked / saved: only the logged-in user's liked or saved posts. */
  scope?: PostScope;
  title: string;
  subtitle: string;
  /** No longer shown; kept so existing callers still compile. */
  icon?: React.ElementType;
  searchPlaceholder: string;
  /** Buttons shown next to the title. */
  actions?: React.ReactNode;
}

const PostCardSkeleton = () => (
  <div className="flex flex-col space-y-3">
    <Skeleton className="h-45 w-full" />
    <div className="space-y-2">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  </div>
);

const sortOptions: { value: PostSort; label: string }[] = [
  { value: "relevance", label: "Best match" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "most-liked", label: "Most liked" },
  { value: "most-discussed", label: "Most discussed" },
  { value: "title-asc", label: "Title (A-Z)" },
  { value: "title-desc", label: "Title (Z-A)" },
];

const numberFormat = new Intl.NumberFormat("en-US");

const allCategories: ("All" | PostCategory)[] = ["All", ...POST_CATEGORIES];

const isSort = (value: string | null): value is PostSort =>
  sortOptions.some((option) => option.value === value);

const isCategory = (value: string | null): value is PostCategory =>
  POST_CATEGORIES.some((category) => category === value);

export default function PostFilterPage({
  category,
  authorId,
  scope = "all",
  title,
  subtitle,
  searchPlaceholder,
  actions,
}: PostFilterPageProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [selectedCategory, setSelectedCategory] = useState<
    "All" | PostCategory
  >(() => {
    if (category) return category;
    const fromUrl = searchParams.get("category");
    return isCategory(fromUrl) ? fromUrl : "All";
  });
  const [searchTerm, setSearchTerm] = useState(searchParams.get("q") || "");
  const [selectedTags, setSelectedTags] = useState<Set<string>>(
    () => new Set(searchParams.get("tags")?.split(",").filter(Boolean) || []),
  );
  // null = the default: "Best match" while searching, "Newest first" otherwise.
  const [sortOrder, setSortOrder] = useState<PostSort | null>(() => {
    const fromUrl = searchParams.get("sort");
    return isSort(fromUrl) ? fromUrl : null;
  });
  const [tagMode, setTagMode] = useState<TagMode>(() =>
    searchParams.get("tagMode") === "all" ? "all" : "any",
  );

  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  // The API only searches letters and numbers ("++" alone is no search).
  const isSearching = /[\p{L}\p{N}]/u.test(debouncedSearchTerm);

  // Best match only makes sense with a search: without one it falls back to newest.
  let effectiveSort: PostSort = sortOrder ?? (isSearching ? "relevance" : "newest");
  if (effectiveSort === "relevance" && !isSearching) effectiveSort = "newest";

  // Any/all only matters with two or more tags.
  const effectiveTagMode: TagMode = selectedTags.size > 1 ? tagMode : "any";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (debouncedSearchTerm) params.set("q", debouncedSearchTerm);
    else params.delete("q");
    if (selectedTags.size > 0)
      params.set("tags", Array.from(selectedTags).join(","));
    else params.delete("tags");
    if (sortOrder !== null) params.set("sort", sortOrder);
    else params.delete("sort");
    if (effectiveTagMode === "all") params.set("tagMode", "all");
    else params.delete("tagMode");
    if (!category && selectedCategory !== "All")
      params.set("category", selectedCategory);
    else if (!category) params.delete("category");

    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [
    debouncedSearchTerm,
    selectedCategory,
    selectedTags,
    sortOrder,
    effectiveTagMode,
    pathname,
    router,
    category,
  ]);

  const activeCategory =
    category || (selectedCategory === "All" ? null : selectedCategory);

  const {
    data: postsData,
    isLoading,
    isFetching,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = usePostList({
    scope,
    category: activeCategory,
    authorId: authorId ?? null,
    q: debouncedSearchTerm,
    tags: Array.from(selectedTags).sort(),
    tagMode: effectiveTagMode,
    sort: effectiveSort,
  });

  const { data: tagCounts } = usePostTags({
    scope,
    category: activeCategory,
    authorId: authorId ?? null,
  });

  // Counts change while someone scrolls (a like can move a post to the next page), so
  // a post already shown is never shown twice.
  const posts: PostSummary[] = [];
  const seenPostIds = new Set<string>();
  for (const page of postsData?.pages ?? []) {
    for (const post of page.posts) {
      if (seenPostIds.has(post.id)) continue;
      seenPostIds.add(post.id);
      posts.push(post);
    }
  }
  const total = postsData?.pages[0]?.total ?? null;

  // Selected tags stay visible even when they are not among the most used.
  const tagPostCounts = new Map(
    (tagCounts ?? []).map((t) => [t.name, t.postsCount]),
  );
  const availableTags = Array.from(
    new Set([...selectedTags, ...(tagCounts ?? []).map((t) => t.name)]),
  );

  const hasMore = hasNextPage;

  const loadMore = () => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  };

  const sentinelRef = useIntersectionObserver({
    onIntersect: loadMore,
    enabled: hasMore && !isFetchNextPageError,
  });

  const handleTagClick = (tag: string) => {
    setSelectedTags((prev) => {
      const newTags = new Set(prev);
      if (newTags.has(tag)) newTags.delete(tag);
      else newTags.add(tag);
      return newTags;
    });
  };

  const clearFilters = () => {
    setSearchTerm("");
    setSelectedTags(new Set());
    setTagMode("any");
    setSortOrder(null);
    if (!category) setSelectedCategory("All");
  };

  const hasActiveFilters =
    searchTerm ||
    selectedTags.size > 0 ||
    sortOrder !== null ||
    (!category && selectedCategory !== "All");

  // "Showing 12 of 48 posts", "Showing 12 of 1,000+ posts".
  let showingText = `Showing ${posts.length} ${posts.length === 1 ? "post" : "posts"}`;
  if (total !== null) {
    const totalText = `${numberFormat.format(total.count)}${total.isCapped ? "+" : ""}`;
    const noun = total.count === 1 && !total.isCapped ? "post" : "posts";
    if (total.count === 0) showingText = "No posts";
    else if (posts.length >= total.count && !total.isCapped)
      showingText = `Showing ${totalText} ${noun}`;
    else showingText = `Showing ${posts.length} of ${totalText} ${noun}`;
  }

  const visibleSortOptions = sortOptions.filter(
    (option) => option.value !== "relevance" || isSearching,
  );

  return (
    <Page>
      <PageHeader title={title.trim()} description={subtitle} actions={actions} />

      <Card className="border bg-card p-4 md:p-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative grow">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/50" />
              <Input
                placeholder={searchPlaceholder}
                className="pl-9 h-11 text-sm border bg-background/50"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 hover:bg-transparent"
                  onClick={() => setSearchTerm("")}
                >
                  <X className="h-3 w-3 text-muted-foreground/30" />
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 md:flex gap-2">
              {!category && (
                <Select
                  value={selectedCategory}
                  onValueChange={(val) =>
                    setSelectedCategory(isCategory(val) ? val : "All")
                  }
                >
                  <SelectTrigger className="h-11 text-xs md:w-37 font-bold bg-background/50 border-border/40">
                    <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    {allCategories.map((cat) => (
                      <SelectItem
                        key={cat}
                        value={cat}
                        className="text-xs font-medium"
                      >
                        {cat === "All" ? "All categories" : formatLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select
                value={effectiveSort}
                onValueChange={(val) => setSortOrder(isSort(val) ? val : null)}
              >
                <SelectTrigger className="h-11 text-xs md:w-37 font-bold bg-background/50 border-border/40">
                  <SelectValue placeholder="Sort" />
                </SelectTrigger>
                <SelectContent>
                  {visibleSortOptions.map((opt) => (
                    <SelectItem
                      key={opt.value}
                      value={opt.value}
                      className="text-xs font-medium"
                    >
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {availableTags.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-4 sm:items-start pt-4 border-t border-border/40">
              <div className="flex sm:flex-col gap-2 items-center sm:items-start shrink-0">
                <h3 className="text-xs font-bold text-muted-foreground/40">
                  Popular tags
                </h3>
                {selectedTags.size > 1 && (
                  <div
                    role="group"
                    aria-label="Show posts that have"
                    className="flex border border-border/40"
                  >
                    {(["any", "all"] as const).map((mode) => (
                      <Button
                        key={mode}
                        variant={tagMode === mode ? "secondary" : "ghost"}
                        size="sm"
                        aria-pressed={tagMode === mode}
                        onClick={() => setTagMode(mode)}
                        className="h-7 px-2.5 text-xs font-bold"
                        title={
                          mode === "any"
                            ? "Posts with at least one of these tags"
                            : "Posts with every one of these tags"
                        }
                      >
                        {mode === "any" ? "Any tag" : "All tags"}
                      </Button>
                    ))}
                  </div>
                )}
              </div>

              <div
                className={cn(
                  "overflow-y-auto max-h-19 pr-1",
                  "scrollbar-thin scrollbar-thumb-primary/20 scrollbar-track-transparent hover:scrollbar-thumb-primary/40 transition-colors",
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
                      className="h-8 px-4 text-xs font-bold transition-all border-border/40"
                    >
                      #{tag}
                      {tagPostCounts.has(tag) && (
                        <span
                          className={cn(
                            "font-medium",
                            selectedTags.has(tag)
                              ? "text-primary-foreground/70"
                              : "text-muted-foreground",
                          )}
                        >
                          {numberFormat.format(tagPostCounts.get(tag) ?? 0)}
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
            {isFetching && !isFetchingNextPage
              ? "Fetching posts..."
              : showingText}
          </p>
          {hasActiveFilters && (
            <Button
              variant="link"
              size="sm"
              onClick={clearFilters}
              className="h-auto p-0 text-xs text-primary font-bold decoration-primary/30"
            >
              Reset filters
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <PostCardSkeleton key={i} />
            ))}
          </div>
        ) : isError && posts.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 border border-dashed bg-muted/20">
            <h3 className="mt-4 font-bold">Connection error</h3>
            <p className="text-xs text-muted-foreground mt-1 font-medium">
              We couldn't load these posts.
            </p>
            <Button
              onClick={() => refetch()}
              variant="outline"
              size="sm"
              className="mt-4 gap-2 font-bold text-xs"
            >
              Retry
            </Button>
          </div>
        ) : posts.length > 0 ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {posts.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>

            {/* 🚜 INFINITE SCROLL FOOTER */}
            <div
              ref={sentinelRef}
              className="py-10 flex flex-col items-center justify-center min-h-25"
            >
              {isFetchingNextPage && (
                <div className="flex flex-col items-center gap-2 animate-in fade-in zoom-in duration-300">
                  <Loader2 className="h-6 w-6 text-primary animate-spin" />
                  <span className="text-xs font-bold text-muted-foreground/40">
                    Loading more...
                  </span>
                </div>
              )}
              {isFetchNextPageError && (
                <div className="flex flex-col items-center gap-3 animate-in slide-in-from-bottom-2 duration-300">
                  <span className="text-xs font-bold text-destructive/60">
                    Failed to load more posts
                  </span>
                  <Button
                    onClick={() => fetchNextPage()}
                    variant="outline"
                    size="sm"
                    className="px-6 border-destructive/20 text-destructive/70 hover:bg-destructive/5 font-bold text-xs"
                  >
                    Try again
                  </Button>
                </div>
              )}
              {!hasMore && posts.length > 0 && (
                <div className="flex items-center gap-4 w-full">
                  <div className="h-px flex-1 bg-border/30" />
                  <span className="text-xs font-bold text-muted-foreground/40">
                    End of the line
                  </span>
                  <div className="h-px flex-1 bg-border/30" />
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center p-16 border border-dashed bg-muted/10 text-center">
            <h3 className="mt-4 text-lg font-bold">
              {isSearching
                ? `No posts match "${debouncedSearchTerm.trim()}"`
                : "No results"}
            </h3>
            {effectiveTagMode === "all" ? (
              <>
                <p className="text-sm text-muted-foreground font-medium">
                  No post has all {selectedTags.size} of these tags.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTagMode("any")}
                  className="mt-4 font-bold text-xs"
                >
                  Show posts with any of them
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground font-medium">
                {isSearching
                  ? "Try fewer or different words, or remove some filters."
                  : "Try adjusting your filters."}
              </p>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
