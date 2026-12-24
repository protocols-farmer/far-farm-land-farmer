// src/components/layouts/pages/admin/log/ModerationLog.tsx
//
// Admin > Moderation log (GET /admin/actions): every action of every admin, newest first,
// filtered by action or kind of target. The log can't be edited or deleted.
"use client";

import React, { useState } from "react";
import Link from "next/link";

import { Page, PageHeader } from "@/components/shared/Page";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MODERATION_ACTIONS,
  MODERATION_TARGET_TYPES,
  actionTargetHref,
  describeAction,
  formatRole,
  useModerationLog,
  type ModerationAction,
  type ModerationActionEntry,
  type ModerationTargetType,
} from "@/lib/features/admin/adminQueries";
import { formatLabel } from "@/lib/utils";
import { ListState, LoadMore, formatDateTime } from "../shared/AdminBits";

const ALL = "all";

/** The details worth showing, as "key: value" lines (nested values as JSON). */
const detailLines = (details: Record<string, unknown>) =>
  Object.entries(details).map(([key, value]) => {
    const shown = typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : JSON.stringify(value);
    return `${formatLabel(key)}: ${shown}`;
  });

export function ModerationEntry({ entry }: { entry: ModerationActionEntry }) {
  const href = actionTargetHref(entry);
  const lines = detailLines(entry.details);
  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">
          {href ? (
            <Link href={href} className="hover:text-primary hover:underline">
              {describeAction(entry)}
            </Link>
          ) : (
            describeAction(entry)
          )}
          <span className="ml-2 text-xs font-normal text-muted-foreground">{formatRole(entry.actor.role)}</span>
        </span>
        <span className="text-xs text-muted-foreground">{formatDateTime(entry.createdAt)}</span>
      </div>
      {entry.reason && <p className="border-l-2 pl-3 text-muted-foreground">{entry.reason}</p>}
      {lines.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Details</summary>
          <ul className="mt-1 space-y-0.5 break-all">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export default function ModerationLog() {
  const [action, setAction] = useState<ModerationAction | null>(null);
  const [targetType, setTargetType] = useState<ModerationTargetType | null>(null);
  const log = useModerationLog({ action, targetType, targetId: null, subjectUserId: null });
  const entries = log.data?.pages.flatMap((page) => page.actions) ?? [];

  return (
    <Page>
      <PageHeader
        title="Moderation log"
        description="Every action of every admin, newest first. Internal notes on issue reports are never copied here."
      />
      <div className="flex flex-wrap gap-2">
        <Select value={action ?? ALL} onValueChange={(v) => setAction(v === ALL ? null : (v as ModerationAction))}>
          <SelectTrigger className="w-56" aria-label="Action">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every action</SelectItem>
            {MODERATION_ACTIONS.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={targetType ?? ALL}
          onValueChange={(v) => setTargetType(v === ALL ? null : (v as ModerationTargetType))}
        >
          <SelectTrigger className="w-44" aria-label="About">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>About anything</SelectItem>
            {MODERATION_TARGET_TYPES.map((item) => (
              <SelectItem key={item} value={item}>
                {formatLabel(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card>
        <CardContent className="pt-2">
          <ListState
            isLoading={log.isLoading}
            isError={log.isError}
            error={log.error}
            isEmpty={entries.length === 0}
            emptyTitle="Nothing in the log"
            emptyDescription="No action matches these filters."
            onRetry={() => log.refetch()}
          />
          {entries.length > 0 && (
            <ul className="divide-y">
              {entries.map((entry) => (
                <ModerationEntry key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
          <LoadMore
            hasNextPage={log.hasNextPage}
            isFetchingNextPage={log.isFetchingNextPage}
            isFetchNextPageError={log.isFetchNextPageError}
            fetchNextPage={log.fetchNextPage}
          />
        </CardContent>
      </Card>
    </Page>
  );
}
