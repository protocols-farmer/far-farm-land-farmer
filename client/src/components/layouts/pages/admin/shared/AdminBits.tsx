// src/components/layouts/pages/admin/shared/AdminBits.tsx
//
// Small pieces every admin page uses: the reason dialog (every moderation action asks
// for a reason, kept in the log and sometimes emailed), "Load more", a person's link,
// and the loading / error / empty states of a list.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Loader2 } from "lucide-react";

import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { ADMIN_LIMITS, type AdminPerson } from "@/lib/features/admin/adminQueries";

export const timeAgo = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true });

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

// ---------------------------------------------------------------- reason dialog

type ReasonDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  /** Red button for removals, bans and deletions. */
  destructive?: boolean;
  /** Put back: the reason may be left empty. */
  optional?: boolean;
  reasonLabel?: string;
  placeholder?: string;
  maxLength?: number;
  /** Extra fields above the reason (suspension length, new role). */
  children?: React.ReactNode;
  /**
   * Return a message to keep the dialog open and show it (a local check); a thrown API
   * error is shown the same way.
   */
  onConfirm: (reason: string) => Promise<string | void>;
};

export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  optional,
  reasonLabel = "Reason",
  placeholder = "What happened, in a sentence or two. Kept in the moderation log.",
  maxLength = ADMIN_LIMITS.reasonMax,
  children,
  onConfirm,
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const close = (next: boolean) => {
    if (pending) return;
    if (!next) {
      setReason("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    setError(null);
    const trimmed = reason.trim();
    if (!optional && trimmed.length < ADMIN_LIMITS.reasonMin) {
      setError(`Please write a reason (at least ${ADMIN_LIMITS.reasonMin} characters).`);
      return;
    }
    if (optional && trimmed !== "" && trimmed.length < ADMIN_LIMITS.reasonMin) {
      setError(`Please write at least ${ADMIN_LIMITS.reasonMin} characters, or leave it empty.`);
      return;
    }
    setPending(true);
    try {
      const problem = await onConfirm(trimmed);
      if (typeof problem === "string") {
        setError(problem);
        return;
      }
      setReason("");
      onOpenChange(false);
    } catch (err) {
      const fieldMessage = isApiError(err)
        ? (err.fields.reason?.[0] ?? err.fields.note?.[0] ?? null)
        : null;
      setError(fieldMessage ?? getErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {children}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="admin-reason">
                {reasonLabel}{" "}
                {optional && <span className="text-xs font-normal text-muted-foreground">(optional)</span>}
              </Label>
              <FieldCounter count={reason.length} max={maxLength} />
            </div>
            <Textarea
              id="admin-reason"
              value={reason}
              maxLength={maxLength}
              onChange={(event) => setReason(event.target.value)}
              placeholder={placeholder}
              rows={4}
            />
          </div>
          {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={submit}
            disabled={pending}
            className="font-bold"
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- people

/** "@username" linking to the admin's page about them; "Deleted user" when gone. */
export function PersonLink({ person, className }: { person: AdminPerson | null; className?: string }) {
  if (!person) return <span className="text-muted-foreground">Deleted user</span>;
  return (
    <Link href={`/admin/users/${person.id}`} className={className ?? "font-medium hover:text-primary hover:underline"}>
      @{person.username}
    </Link>
  );
}

// ---------------------------------------------------------------- lists

type ListStateProps = {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isEmpty: boolean;
  emptyTitle: string;
  emptyDescription?: string;
  onRetry: () => void;
};

/** Loading rows, an error with "Try again", or the empty message. null when there is data. */
export function ListState({
  isLoading,
  isError,
  error,
  isEmpty,
  emptyTitle,
  emptyDescription,
  onRetry,
}: ListStateProps) {
  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (isError) {
    return (
      <EmptyState
        title="We couldn't load this list"
        description={getErrorMessage(error)}
        action={
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        }
      />
    );
  }
  if (isEmpty) return <EmptyState title={emptyTitle} description={emptyDescription} />;
  return null;
}

export function LoadMore({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError = false,
  fetchNextPage,
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** The last "Load more" failed: say so, and the button retries. */
  isFetchNextPageError?: boolean;
  fetchNextPage: () => void;
}) {
  if (!hasNextPage) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-4">
      {isFetchNextPageError && !isFetchingNextPage && (
        <p className="text-xs font-bold text-destructive/70">Couldn&apos;t load more.</p>
      )}
      <Button variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
        {isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {isFetchingNextPage ? "Loading..." : isFetchNextPageError ? "Try again" : "Load more"}
      </Button>
    </div>
  );
}

