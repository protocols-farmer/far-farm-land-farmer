// src/components/layouts/pages/home/TopOfTheWeek.tsx
// The posts members engaged with most in the last 7 days (GET /posts/top-week: like 1
// point, save 2, comment 3; the author's own don't count). Up to five, never filler:
// a quiet week shows fewer, an empty week a short note instead of the list.
// Numbered entries; the chosen one opens on a paper card. On large
// screens the list sits beside the card. On smaller screens it becomes a
// swipeable row right above the card, and the card has previous / next
// buttons, so switching never needs a scroll back up.
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Heart, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { getPostHref } from "@/lib/utils/url";
import {
  useTopOfTheWeek,
  type TopWeekPost,
} from "@/lib/features/posts/postQueries";
import type { PostCategory } from "@/lib/features/posts/postTypes";
import { Skeleton } from "@/components/ui/skeleton";
import {
  MapBackdrop,
  SectionHeading,
  SketchPlate,
  Stamp,
  type,
} from "./ArchiveDecor";

const categoryLabel = (category: PostCategory) =>
  category.charAt(0) + category.slice(1).toLowerCase();

const authorName = (entry: TopWeekPost) =>
  entry.author?.displayName ?? "Deleted user";

/** "this week: 12 likes, 2 saves, 3 comments" (only what happened). */
const weekNote = (entry: TopWeekPost) => {
  const parts: string[] = [];
  const add = (count: number, one: string, many: string) => {
    if (count > 0) parts.push(`${count} ${count === 1 ? one : many}`);
  };
  add(entry.week.likes, "like", "likes");
  add(entry.week.saves, "save", "saves");
  add(entry.week.comments, "comment", "comments");
  return `this week: ${parts.join(", ")}`;
};

function EntryCard({
  entry,
  rank,
  count,
  onStep,
}: {
  entry: TopWeekPost;
  rank: number;
  count: number;
  onStep: (delta: number) => void;
}) {
  const image = entry.images[0]?.url;
  return (
    <article className="parchment old-paper animate-fade-in-up p-5 sm:p-6 md:rotate-[0.4deg] md:p-8">
      {/* Paper clip on the top edge. */}
      <span
        aria-hidden
        className="absolute -top-3 left-8 h-10 w-4 border-2 border-paper-muted bg-transparent"
        style={{ borderRadius: "9999px" }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-double border-paper-foreground/40 pb-3 text-xs text-paper-muted sm:text-sm">
        <span>#{rank} this week</span>
        <span>
          {entry.publishedAt
            ? format(new Date(entry.publishedAt), "MMM d, yyyy")
            : ""}
        </span>
      </div>

      <div className="mt-4 flex flex-col-reverse items-start gap-3 sm:mt-5 sm:flex-row sm:justify-between sm:gap-4">
        <h3 className={type.h3}>{entry.title}</h3>
        <Stamp className="shrink-0 sm:mt-1">
          {categoryLabel(entry.category)}
        </Stamp>
      </div>
      <p className="mt-2 text-xs text-paper-muted sm:text-sm">
        By {authorName(entry)}
        {entry.author && ` (@${entry.author.username})`}
      </p>

      <div className="mt-5 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-6">
        <div>
          <SketchPlate
            src={image}
            alt={`Sketch for ${entry.title}`}
            sizes="(max-width: 768px) 90vw, 30vw"
          />
          <p className="ml-auto mt-2 max-w-[16rem] text-right text-xs italic leading-snug text-paper-accent sm:text-sm">
            {weekNote(entry)}
          </p>
        </div>

        <div className="space-y-4 text-sm leading-relaxed sm:text-base">
          <p>{entry.description}</p>

          <ul className="flex flex-wrap gap-2">
            {entry.tags.map((tag) => (
              <li
                key={tag}
                className="border border-paper-foreground/30 px-2 py-0.5 text-xs"
              >
                #{tag}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-paper-foreground/40 pt-4 text-sm md:mt-8">
        <span className="flex items-center gap-4 text-paper-muted">
          <span className="flex items-center gap-1.5">
            <Heart className="h-4 w-4" aria-hidden /> {entry.counts.likes}
            <span className="sr-only">likes</span>
          </span>
          <span className="flex items-center gap-1.5">
            <MessageSquare className="h-4 w-4" aria-hidden />{" "}
            {entry.counts.comments}
            <span className="sr-only">comments</span>
          </span>
        </span>
        <Link
          href={getPostHref(entry.id)}
          className="border border-paper-foreground px-3 py-1.5 transition-colors hover:bg-paper-foreground hover:text-paper"
        >
          {entry.category === "PROJECT" ? "View project" : "Read post"}
        </Link>
      </div>

      {/* Smaller screens: move through the list without scrolling back up. */}
      {count > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm lg:hidden">
          <button
            type="button"
            onClick={() => onStep(-1)}
            className="px-1 py-2 text-paper-muted hover:text-paper-foreground"
          >
            Previous
          </button>
          <span className="text-paper-muted">
            {rank} of {count}
          </span>
          <button
            type="button"
            onClick={() => onStep(1)}
            className="px-1 py-2 font-semibold hover:text-paper-destructive"
          >
            Next
          </button>
        </div>
      )}
    </article>
  );
}

export default function TopOfTheWeek() {
  const { data, isLoading, isError } = useTopOfTheWeek();
  const posts = data?.posts ?? [];
  const COUNT = posts.length;

  return (
    <section aria-labelledby="top5-title" className="relative py-2 md:py-6">
      <MapBackdrop className="-inset-x-8" />
      <div className="relative">
        <SectionHeading id="top5-title" title="Top of the Week" />
        {isLoading ? (
          <div className="mt-6 grid gap-5 md:mt-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-12">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        ) : isError ? (
          <p className="mt-6 text-sm text-muted-foreground md:mt-10">
            We couldn&apos;t load this week&apos;s top posts. Please try again
            later.
          </p>
        ) : COUNT === 0 ? (
          <div className="parchment old-paper mt-6 max-w-xl p-6 md:mt-10">
            <p className="font-semibold">Nothing yet this week.</p>
            <p className="mt-1 text-sm text-paper-muted">
              Posts rise here when members like, save and comment on them. Be
              the first:
            </p>
            <Link
              href="/posts/create"
              className="mt-4 inline-block border border-paper-foreground px-3 py-1.5 text-sm transition-colors hover:bg-paper-foreground hover:text-paper"
            >
              Share a post
            </Link>
          </div>
        ) : (
          <TopList posts={posts} />
        )}
      </div>
    </section>
  );
}

function TopList({ posts }: { posts: TopWeekPost[] }) {
  const COUNT = posts.length;
  const [active, setActive] = useState(0);
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The list can shrink on a refetch: never point past its end.
  const current = Math.min(active, COUNT - 1);
  const entry = posts[current]!;

  // In the swipeable row, keep the chosen entry in view (no page scroll).
  useEffect(() => {
    const list = listRef.current;
    const tab = tabsRef.current[current];
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const item = tab.parentElement as HTMLElement;
    list.scrollTo({ left: item.offsetLeft - 16, behavior: "smooth" });
  }, [current]);

  // From the card's previous / next buttons: if the card's top has scrolled
  // above the screen, bring it back so the new entry is read from the top.
  const step = (delta: number) => {
    setActive((i) => (i + delta + COUNT) % COUNT);
    const panel = panelRef.current;
    if (panel && panel.getBoundingClientRect().top < 0) {
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // Arrow keys move between entries, as in any tab list.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const forward = e.key === "ArrowDown" || e.key === "ArrowRight";
    const back = e.key === "ArrowUp" || e.key === "ArrowLeft";
    if (!forward && !back) return;
    e.preventDefault();
    const next = (current + (forward ? 1 : -1) + COUNT) % COUNT;
    setActive(next);
    tabsRef.current[next]?.focus();
  };

  return (
    <div className="mt-6 grid gap-5 md:mt-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-12">
      <ol
        ref={listRef}
        role="tablist"
        aria-label="Top of the week"
        onKeyDown={onKeyDown}
        className={cn(
          // Small screens: one swipeable row.
          "relative -mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:-mx-6 md:scroll-px-6 md:px-6",
          // Large screens: a plain numbered list beside the card.
          "lg:mx-0 lg:block lg:space-y-7 lg:self-start lg:overflow-visible lg:px-0 lg:pb-0",
        )}
      >
        {posts.map((item, i) => {
          const selected = i === current;
          return (
            <li
              key={item.id}
              role="presentation"
              className="shrink-0 snap-start"
            >
              <button
                ref={(el) => {
                  tabsRef.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`top5-tab-${i}`}
                aria-selected={selected}
                aria-controls="top5-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => setActive(i)}
                className={cn(
                  "group flex w-52 items-start gap-3 border p-3 text-left transition-colors",
                  selected
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card/60",
                  "lg:w-full lg:border-0 lg:bg-transparent lg:p-0",
                )}
              >
                <span
                  className={cn(
                    "text-xl font-bold leading-none transition-colors lg:text-2xl",
                    selected
                      ? "text-primary"
                      : "text-muted-foreground/60 group-hover:text-foreground",
                  )}
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs text-muted-foreground lg:text-sm">
                    {categoryLabel(item.category)}, {authorName(item)}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 line-clamp-2 text-sm font-semibold leading-snug transition-colors lg:line-clamp-none lg:text-base",
                      selected
                        ? "text-foreground"
                        : "text-foreground/70 group-hover:text-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div
        ref={panelRef}
        id="top5-panel"
        role="tabpanel"
        aria-labelledby={`top5-tab-${current}`}
        className="scroll-mt-20"
      >
        <EntryCard
          key={entry.id}
          entry={entry}
          rank={current + 1}
          count={COUNT}
          onStep={step}
        />
      </div>
    </div>
  );
}
