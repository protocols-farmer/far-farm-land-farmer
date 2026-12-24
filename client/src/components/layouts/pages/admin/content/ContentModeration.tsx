// src/components/layouts/pages/admin/content/ContentModeration.tsx
//
// Admin > Posts / Comments / Opportunities / Updates (GET /admin/<kind>): search, show
// visible or removed, and remove or put back (POST /admin/<kind>/:id/remove|restore).
// Removed content stays 30 days (it can be put back), then goes for good. Content hidden
// automatically by reports is decided in Reports, but can be put back from here too.
// ?state=removed and ?status=pending|held|... in the URL preselect the filters (links
// from the dashboard).
"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { Search } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDebounce } from "@/hooks/useDebounce";
import {
  ADMIN_CONTENT_STATES,
  ADMIN_LIMITS,
  ADMIN_OPPORTUNITY_STATUSES,
  useAdminContent,
  useAdminContentAction,
  type AdminCommentRow,
  type AdminContentKind,
  type AdminContentRow,
  type AdminContentState,
  type AdminOpportunityRow,
  type AdminOpportunityStatus,
  type AdminPostRow,
  type AdminRemoval,
  type AdminUpdateRow,
} from "@/lib/features/admin/adminQueries";
import { POST_CATEGORIES } from "@/lib/features/posts/postQueries";
import { UPDATE_CATEGORIES } from "@/lib/features/updates/updateQueries";
import { formatLabel } from "@/lib/utils";
import { ListState, LoadMore, PersonLink, ReasonDialog, formatDateTime, timeAgo } from "../shared/AdminBits";

const ALL = "all";

const TEXT: Record<AdminContentKind, { title: string; one: string; description: string; search: string }> = {
  posts: {
    title: "Posts",
    one: "post",
    description: "Every published post. A removed post disappears for everyone; its author gets an email with your reason.",
    search: "Search title or description",
  },
  comments: {
    title: "Comments",
    one: "comment",
    description: "Every comment. A removed comment shows as \"removed\" to everyone; its replies stay.",
    search: "Search the text",
  },
  opportunities: {
    title: "Opportunities",
    one: "opportunity",
    description: "Every opportunity. Approve or turn down new ones on the opportunity's own page; remove or put back here.",
    search: "Search title or company",
  },
  updates: {
    title: "Updates",
    one: "update",
    description: "The team's release notes and announcements.",
    search: "Search the title",
  },
};

const STATE_WORDS: Record<AdminContentState, string> = {
  all: "Visible and removed",
  visible: "Visible",
  removed: "Removed",
};

const OPPORTUNITY_STATUS_WORDS: Record<AdminOpportunityStatus, string> = {
  pending: "Waiting for review",
  published: "Published",
  rejected: "Turned down",
  closed: "Closed",
  held: "Held by reports",
};

export default function ContentModeration({ kind }: { kind: AdminContentKind }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <ContentModerationInner kind={kind} />
    </Suspense>
  );
}

function ContentModerationInner({ kind }: { kind: AdminContentKind }) {
  const params = useSearchParams();
  const initialState = params.get("state");
  const initialStatus = params.get("status");

  const [search, setSearch] = useState("");
  const q = useDebounce(search, 350);
  const [state, setState] = useState<AdminContentState>(
    ADMIN_CONTENT_STATES.includes(initialState as AdminContentState) ? (initialState as AdminContentState) : "all",
  );
  const [category, setCategory] = useState<string | null>(null);
  const [status, setStatus] = useState<AdminOpportunityStatus | null>(
    ADMIN_OPPORTUNITY_STATUSES.includes(initialStatus as AdminOpportunityStatus)
      ? (initialStatus as AdminOpportunityStatus)
      : null,
  );
  const [reported, setReported] = useState(false);

  const list = useAdminContent(kind, { q, state, category, status, reported });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const text = TEXT[kind];
  const categories: readonly string[] | null =
    kind === "posts" ? POST_CATEGORIES : kind === "updates" ? UPDATE_CATEGORIES : null;

  return (
    <Page>
      <PageHeader title={text.title} description={text.description} />

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            maxLength={ADMIN_LIMITS.searchMax}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={text.search}
            className="pl-9"
            aria-label={text.search}
          />
        </div>
        <Select value={state} onValueChange={(v) => setState(v as AdminContentState)}>
          <SelectTrigger className="w-48" aria-label="Visible or removed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ADMIN_CONTENT_STATES.map((item) => (
              <SelectItem key={item} value={item}>
                {STATE_WORDS[item]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {categories && (
          <Select value={category ?? ALL} onValueChange={(v) => setCategory(v === ALL ? null : v)}>
            <SelectTrigger className="w-44" aria-label="Category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every category</SelectItem>
              {categories.map((item) => (
                <SelectItem key={item} value={item}>
                  {formatLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {kind === "opportunities" && (
          <>
            <Select
              value={status ?? ALL}
              onValueChange={(v) => setStatus(v === ALL ? null : (v as AdminOpportunityStatus))}
            >
              <SelectTrigger className="w-48" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every status</SelectItem>
                {ADMIN_OPPORTUNITY_STATUSES.map((item) => (
                  <SelectItem key={item} value={item}>
                    {OPPORTUNITY_STATUS_WORDS[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant={reported ? "default" : "outline"} onClick={() => setReported(!reported)}>
              Reported only
            </Button>
          </>
        )}
      </div>

      <Card>
        <CardContent className="pt-2">
          <ListState
            isLoading={list.isLoading}
            isError={list.isError}
            error={list.error}
            isEmpty={items.length === 0}
            emptyTitle={`No ${text.title.toLowerCase()} found`}
            emptyDescription="Try another search or filter."
            onRetry={() => list.refetch()}
          />
          {items.length > 0 && (
            <ul className="divide-y">
              {items.map((item) => (
                <ContentItem key={item.id} kind={kind} item={item} />
              ))}
            </ul>
          )}
          <LoadMore
            hasNextPage={list.hasNextPage}
            isFetchingNextPage={list.isFetchingNextPage}
            isFetchNextPageError={list.isFetchNextPageError}
            fetchNextPage={list.fetchNextPage}
          />
        </CardContent>
      </Card>
    </Page>
  );
}

// ---------------------------------------------------------------- one row

function ContentItem<K extends AdminContentKind>({ kind, item }: { kind: K; item: AdminContentRow[K] }) {
  const action = useAdminContentAction();
  const [dialog, setDialog] = useState<"remove" | "restore" | null>(null);
  const one = TEXT[kind].one;
  const removal = item.removal;

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        {kind === "posts" && <PostSummary row={item as AdminPostRow} />}
        {kind === "comments" && <CommentSummary row={item as AdminCommentRow} />}
        {kind === "opportunities" && <OpportunitySummary row={item as AdminOpportunityRow} />}
        {kind === "updates" && <UpdateSummary row={item as AdminUpdateRow} />}
        {removal && <RemovalNote removal={removal} />}
      </div>
      <div className="shrink-0">
        {removal ? (
          <Button variant="outline" size="sm" onClick={() => setDialog("restore")}>
            Put back
          </Button>
        ) : (
          <Button variant="destructive" size="sm" onClick={() => setDialog("remove")}>
            Remove
          </Button>
        )}
      </div>

      <ReasonDialog
        open={dialog === "remove"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Remove this ${one}`}
        description={`It disappears for everyone. The author is told your reason. You can put it back for ${ADMIN_LIMITS.removedRetentionDays} days; after that it is deleted for good.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async (reason) => {
          await action.mutateAsync({ kind, id: item.id, action: "remove", reason });
          toast.success(`The ${one} is removed.`);
        }}
      />
      <ReasonDialog
        open={dialog === "restore"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Put this ${one} back`}
        description={
          removal?.automatic
            ? "It was hidden automatically by reports. Putting it back also dismisses those reports."
            : "It shows again for everyone."
        }
        confirmLabel="Put back"
        optional
        onConfirm={async (reason) => {
          await action.mutateAsync({ kind, id: item.id, action: "restore", reason });
          toast.success(`The ${one} is back.`);
        }}
      />
    </li>
  );
}

function RemovalNote({ removal }: { removal: AdminRemoval }) {
  return (
    <div className="mt-2 border-l-2 border-destructive pl-3 text-xs">
      <p className="font-semibold text-destructive">
        {removal.automatic ? "Hidden automatically by reports" : "Removed"} {timeAgo(removal.removedAt)}
        {!removal.automatic && (
          <>
            {" "}
            by <PersonLink person={removal.removedBy} />
          </>
        )}
      </p>
      {!removal.automatic && <p className="text-muted-foreground">{removal.reason}</p>}
      {removal.deleteAfter && (
        <p className="text-muted-foreground">Deleted for good on {formatDateTime(removal.deleteAfter)}.</p>
      )}
      {removal.automatic && (
        <p className="text-muted-foreground">Waiting for a decision in Reports. It is never deleted on its own.</p>
      )}
    </div>
  );
}

function AuthorLine({
  author,
  hidden,
  extra,
}: {
  author: AdminPostRow["author"];
  hidden: boolean;
  extra?: React.ReactNode;
}) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <PersonLink person={author} />
      {hidden && <Badge variant="outline">Author suspended or banned</Badge>}
      {extra}
    </p>
  );
}

function PostSummary({ row }: { row: AdminPostRow }) {
  return (
    <>
      <Link href={`/posts/${row.id}`} className="font-medium hover:text-primary hover:underline">
        {row.title}
      </Link>
      <AuthorLine
        author={row.author}
        hidden={row.authorHidden}
        extra={
          <span>
            {formatLabel(row.category)}, {timeAgo(row.publishedAt)}, {row.likesCount} likes,{" "}
            {row.commentsCount} comments, {row.viewsCount} views
          </span>
        }
      />
    </>
  );
}

function CommentSummary({ row }: { row: AdminCommentRow }) {
  return (
    <>
      <p className="line-clamp-3 whitespace-pre-line text-sm">{row.text}</p>
      <AuthorLine
        author={row.author}
        hidden={row.authorHidden}
        extra={
          <span>
            on{" "}
            <Link href={`/posts/${row.post.id}`} className="hover:underline">
              {row.post.title}
            </Link>
            , {timeAgo(row.createdAt)}
            {row.parentId && ", reply"}
            {row.editedAt && ", edited"}
          </span>
        }
      />
    </>
  );
}

function OpportunitySummary({ row }: { row: AdminOpportunityRow }) {
  let status = OPPORTUNITY_STATUS_WORDS[row.status];
  if (row.closed) status = "Closed";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/opportunities/${row.id}`} className="font-medium hover:text-primary hover:underline">
          {row.title}
        </Link>
        <Badge variant={row.status === "published" && !row.closed ? "secondary" : "outline"}>{status}</Badge>
        {row.heldForReports && <Badge variant="destructive">Held by reports</Badge>}
        {row.openReportsCount > 0 && (
          <Link href={`/admin/reports/opportunity/${row.id}`} className="text-xs text-destructive hover:underline">
            {row.openReportsCount} open {row.openReportsCount === 1 ? "report" : "reports"}
          </Link>
        )}
      </div>
      <AuthorLine
        author={row.poster}
        hidden={row.posterHidden}
        extra={
          <span>
            {row.companyName}, {row.location}, sent {timeAgo(row.submittedAt)}, closes{" "}
            {new Date(row.closesAt).toLocaleDateString()}
          </span>
        }
      />
    </>
  );
}

function UpdateSummary({ row }: { row: AdminUpdateRow }) {
  return (
    <>
      <Link href={`/updates/${row.id}`} className="font-medium hover:text-primary hover:underline">
        {row.version ? `${row.version}: ` : ""}
        {row.title}
      </Link>
      <AuthorLine
        author={row.author}
        hidden={false}
        extra={
          <span>
            {formatLabel(row.category)}, {timeAgo(row.publishedAt)}
            {row.editedAt && ", edited"}
          </span>
        }
      />
    </>
  );
}
