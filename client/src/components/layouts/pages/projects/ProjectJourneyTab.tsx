//src/components/pages/projects/ProjectJourneyTab.tsx
"use client";

import { formatLabel } from "@/lib/utils";

import React, { useState } from "react";
import type { PostSummary } from "@/lib/features/posts/postQueries";
import {
  useCreateJourneyEntry,
  useDeleteJourneyEntry,
  useJourney,
  useUpdateJourneyEntry,
  type JourneyEntry,
  type JourneyFields,
} from "@/lib/features/projectUpdate/journeyQueries";
import { getErrorMessage } from "@/lib/api/client";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontal, ArrowUpRight } from "lucide-react";
import { format, parseISO } from "date-fns";
import toast from "react-hot-toast";
import ProjectUpdateForm from "./ProjectUpdateForm";
import Image from "next/image";
import EmptyState from "@/components/shared/EmptyState";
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

/** "github.com/owner/repo/pull/12" reads better than the full URL. */
const linkLabel = (url: string) => {
  try {
    const { hostname } = new URL(url);
    return hostname.endsWith("github.com") ? "View on GitHub" : `Visit ${hostname.replace(/^www\./, "")}`;
  } catch {
    return "Open link";
  }
};

interface ProjectJourneyTabProps {
  post: PostSummary;
  isAuthor: boolean;
}

export default function ProjectJourneyTab({
  post,
  isAuthor,
}: ProjectJourneyTabProps) {
  // State to manage the Create/Edit dialog
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // State to hold the update being edited. If null, dialog is in "create" mode.
  const [editingUpdate, setEditingUpdate] = useState<JourneyEntry | null>(
    null,
  );

  const { data: entries = [], isLoading, isError, refetch } = useJourney(post.id);
  const createEntry = useCreateJourneyEntry(post.id);
  const updateEntry = useUpdateJourneyEntry(post.id);
  const deleteEntry = useDeleteJourneyEntry(post.id);

  const handleOpenCreateDialog = () => {
    setEditingUpdate(null);
    setIsDialogOpen(true);
  };

  const handleOpenEditDialog = (update: JourneyEntry) => {
    setEditingUpdate(update);
    setIsDialogOpen(true);
  };

  const handleDelete = async (entryId: string) => {
    try {
      await deleteEntry.mutateAsync(entryId);
      toast.success("Entry deleted.");
    } catch (err) {
      toast.error(getErrorMessage(err, "Couldn't delete the entry."));
    }
  };

  const handleFormSubmit = async (fields: JourneyFields) => {
    const mutationPromise = editingUpdate
      ? updateEntry.mutateAsync({ entryId: editingUpdate.id, fields })
      : createEntry.mutateAsync(fields);

    try {
      await toast.promise(mutationPromise, {
        loading: editingUpdate ? "Saving changes..." : "Adding the entry...",
        success: editingUpdate ? "Entry saved." : "Entry added.",
        error: (err) => getErrorMessage(err, "Something went wrong. Please try again."),
      });
      setIsDialogOpen(false);
      setEditingUpdate(null);
    } catch {
      // toast.promise already showed the error.
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="space-y-2 border-l pl-6">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 border border-dashed bg-muted/20 p-10 text-center">
        <p className="text-sm font-medium text-muted-foreground">
          We couldn&apos;t load the journey.
        </p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isAuthor && (
        <div className="flex justify-end">
          <Button onClick={handleOpenCreateDialog}>Add journey entry</Button>
        </div>
      )}

      {entries.length > 0 ? (
        <ol className="border-l">
          {entries.map((update) => (
            <li key={update.id} className="relative pb-10 pl-6 last:pb-0">
              <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 bg-primary" />
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm text-muted-foreground">
                    <span className="font-medium text-primary">{update.version}</span>
                    <span aria-hidden className="inline-block w-3" />
                    {format(parseISO(update.date), "MMM d, yyyy")}
                    <span aria-hidden className="inline-block w-3" />
                    {formatLabel(update.category)}
                  </p>
                  <h3 className="text-lg font-semibold leading-snug text-foreground">
                    {update.title}
                  </h3>
                </div>
                {isAuthor && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        aria-label="Entry options"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => handleOpenEditDialog(update)}>
                        Edit
                      </DropdownMenuItem>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <DropdownMenuItem
                            onSelect={(e) => e.preventDefault()}
                            className="text-destructive focus:text-destructive"
                          >
                            Delete
                          </DropdownMenuItem>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
                            <AlertDialogDescription>
                              This permanently removes it from the journey.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleDelete(update.id)}
                              className="bg-destructive hover:bg-destructive/90"
                            >
                              Delete
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              <p className="mt-2 max-w-2xl whitespace-pre-line break-words text-sm leading-relaxed text-muted-foreground">
                {update.description}
              </p>
              {update.image && (
                <div className="relative mt-4 aspect-video w-full max-w-lg overflow-hidden border">
                  <Image
                    src={update.image.url}
                    alt={`Image for ${update.title}`}
                    fill
                    sizes="(max-width: 768px) 100vw, 512px"
                    className="object-cover"
                  />
                </div>
              )}
              {update.linkUrl && (
                <a
                  href={update.linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  {linkLabel(update.linkUrl)}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          title="No journey entries yet"
          description={
            isAuthor
              ? "Add your first entry to document how the project is going."
              : "The author hasn't added any journey entries yet."
          }
        />
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingUpdate ? "Edit journey entry" : "Add journey entry"}
            </DialogTitle>
            <DialogDescription>
              {editingUpdate
                ? "Change the details of this entry."
                : "Write down what changed in the project."}
            </DialogDescription>
          </DialogHeader>
          <ProjectUpdateForm
            mode={editingUpdate ? "edit" : "create"}
            initialData={editingUpdate ?? undefined}
            onSubmit={handleFormSubmit}
            isSubmitting={createEntry.isPending || updateEntry.isPending}
            onCancel={() => setIsDialogOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
