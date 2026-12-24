// src/components/layouts/pages/updates/UpdateEmailPanel.tsx
//
// On an update's page, for its author or an admin: email it once to everyone
// subscribed to its topic, then follow how the sending went.
"use client";

import { format } from "date-fns";
import toast from "react-hot-toast";
import { Loader2, Mail } from "lucide-react";

import {
  useEmailUpdate,
  useUpdateEmailStatus,
  type UpdateEmailTopic,
} from "@/lib/features/updates/updateQueries";
import { getErrorMessage } from "@/lib/api/client";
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

const TOPIC_LABELS: Record<UpdateEmailTopic, string> = {
  platform_updates: "Platform updates",
  news_and_offers: "News and offers",
};

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export default function UpdateEmailPanel({ updateId }: { updateId: string }) {
  const status = useUpdateEmailStatus(updateId, true);
  const emailUpdate = useEmailUpdate();

  if (status.isPending) {
    return <Skeleton className="h-20 w-full" />;
  }
  if (status.isError || !status.data) {
    return (
      <p className="border p-4 text-sm text-muted-foreground">
        {getErrorMessage(status.error, "We couldn't load the email status of this update.")}
      </p>
    );
  }

  const data = status.data;
  const topicLabel = TOPIC_LABELS[data.topic];

  const handleSend = () => {
    emailUpdate.mutate(updateId, {
      onSuccess: (result) =>
        toast.success(
          result.queued.count === 0
            ? "Nobody is subscribed yet, so no email was sent."
            : `Sending to ${people(result.queued.count)}.`,
        ),
      onError: (err) => toast.error(getErrorMessage(err, "We couldn't send this update. Please try again.")),
    });
  };

  return (
    <section className="space-y-3 border p-4" aria-label="Email this update">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Mail className="h-4 w-4" /> Email
      </div>

      {data.emailed ? (
        <div className="space-y-1 text-sm">
          <p>
            Emailed to {people(data.emailed.count)} subscribed to {topicLabel} on{" "}
            {format(new Date(data.emailed.at), "MMMM d, yyyy 'at' HH:mm")}.
          </p>
          {data.delivery && (
            <p className="text-muted-foreground">
              {data.delivery.sent} sent
              {data.delivery.pending > 0 && `, ${data.delivery.pending} still sending`}
              {data.delivery.skipped > 0 && `, ${data.delivery.skipped} skipped (unsubscribed or unreachable)`}
              {data.delivery.failed > 0 && `, ${data.delivery.failed} failed`}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {data.subscribers === 0
              ? `Nobody is subscribed to ${topicLabel} yet.`
              : `${people(data.subscribers)} subscribed to ${topicLabel}.`}{" "}
            An update can be emailed once.
          </p>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" disabled={emailUpdate.isPending || data.subscribers === 0}>
                {emailUpdate.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Email subscribers
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Email this update to {people(data.subscribers)}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Everyone subscribed to {topicLabel} gets it. You can only do this once, and edits
                  made after sending won&apos;t reach their inbox. Use &quot;Send me a test&quot; on
                  the edit page first if you want to check how it looks.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={handleSend}>Send</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    </section>
  );
}
