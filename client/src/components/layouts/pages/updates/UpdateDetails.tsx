//src/components/pages/updates/UpdateDetails.tsx
"use client";

import React, { useMemo } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import DOMPurify from "dompurify";
import { Remarkable } from "remarkable";
import { linkify } from "remarkable/linkify";
import toast from "react-hot-toast";
import Link from "next/link";
import { Loader2 } from "lucide-react";

import { useAppUpdate, useDeleteUpdate } from "@/lib/features/updates/updateQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { formatLabel, formatVersion } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import { AuthorAvatar, AuthorLink } from "@/components/shared/PostAuthor";
import UpdateEmailPanel from "./UpdateEmailPanel";

// Markdown as written; raw HTML in it is not rendered (escaped), and the result is
// sanitized again before it is shown.
const md = new Remarkable({ html: false, typographer: true }).use(linkify);

export default function UpdateDetails({ updateId }: { updateId: string }) {
  const router = useRouter();
  const { data: update, isLoading, isError, error, refetch } = useAppUpdate(updateId);
  const deleteUpdate = useDeleteUpdate();

  const renderedContent = useMemo(() => {
    const content = update?.content;
    if (!content) return "";
    return DOMPurify.sanitize(md.render(content));
  }, [update?.content]);

  const handleDelete = async () => {
    try {
      await deleteUpdate.mutateAsync(updateId);
      toast.success("Update deleted.");
      router.push("/updates");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't delete the update. Please try again."));
    }
  };

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-96 w-full" />
      </Page>
    );
  }

  if (isError || !update) {
    const notFound = isApiError(error) && error.status === 404;
    return (
      <Page width="narrow">
        <EmptyState
          title={notFound ? "Update not found" : "Couldn't load this update"}
          description={notFound ? "It may have been deleted." : "Check your connection and try again."}
          action={
            notFound ? (
              <Button variant="outline" asChild>
                <Link href="/updates">Back to updates</Link>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => refetch()}>
                Try again
              </Button>
            )
          }
        />
      </Page>
    );
  }

  const canEdit = update.viewer?.canEdit ?? false;
  const canDelete = update.viewer?.canDelete ?? false;

  return (
    <Page width="narrow">
      <article className="space-y-8">
        <PageHeader
          back={{ href: "/updates", label: "All updates" }}
          eyebrow={update.version ? `Version : ${formatVersion(update.version)}` : undefined}
          title={update.title}
          description={`${formatLabel(update.category)}, Published ${format(new Date(update.publishedAt), "MMMM d, yyyy")}${
            update.editedAt ? `, Edited ${format(new Date(update.editedAt), "MMMM d, yyyy")}` : ""
          }`}
        />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <AuthorLink author={update.author} className="flex items-center gap-3">
            <AuthorAvatar author={update.author} className="h-9 w-9" />
            <span className="text-sm font-semibold">{update.author?.displayName ?? "Far Farm Land"}</span>
          </AuthorLink>

          {(canEdit || canDelete) && (
            <div className="flex flex-wrap gap-2">
              {canEdit && (
                <Button asChild variant="outline">
                  <Link href={`/updates/${update.id}/update`}>Edit</Link>
                </Button>
              )}
              {canDelete && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" className="text-destructive hover:bg-destructive/10">
                      Delete
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete this update?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This will permanently delete the update. You can&apos;t undo this.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={handleDelete}
                        disabled={deleteUpdate.isPending}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      >
                        {deleteUpdate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete"}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          )}
        </div>

        {canEdit && <UpdateEmailPanel updateId={update.id} />}

        <div
          className="prose prose-zinc max-w-none wrap-break-word border-t pt-8 dark:prose-invert prose-headings:font-semibold prose-p:text-foreground/90"
          dangerouslySetInnerHTML={{ __html: renderedContent }}
        />
      </article>
    </Page>
  );
}
