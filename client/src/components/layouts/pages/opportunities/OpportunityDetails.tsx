//src/components/pages/opportunities/OpportunityDetails.tsx
//
// One opportunity. Besides reading it:
//   * its poster sees its review status (and the reason, when it was not approved),
//     and can edit, close it early or delete it;
//   * reviewers approve or reject it (with a reason the poster reads);
//   * other members can report it (scam, spam...); three reports hide it until a
//     reviewer looks.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, CheckCircle2, ChevronLeft, Clock, Flag, Loader2, Lock, XCircle } from "lucide-react";
import {
  OPPORTUNITY_LIMITS as L,
  REPORT_REASONS,
  ROLES_THAT_PUBLISH_DIRECTLY,
  formatReportReason,
  useApproveOpportunity,
  useCloseOpportunity,
  useDeleteOpportunity,
  useOpportunity,
  useRejectOpportunity,
  useReportOpportunity,
  type Opportunity,
  type ReportReason,
} from "@/lib/features/opportunities/opportunityQueries";
import { useMe } from "@/lib/features/auth/authQueries";
import { useAuthAction } from "@/hooks/useAuthAction";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import { Page } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import OpportunityView from "./OpportunityView";

// ---------------------------------------------------------------- status notes

function StatusBanner({ opportunity }: { opportunity: Opportunity }) {
  const review = opportunity.review;
  const isReviewer = opportunity.viewer?.canReview ?? false;

  if (opportunity.status === "pending") {
    const held = review?.heldForReports ?? false;
    return (
      <Alert className="border-primary/40 bg-primary/5">
        <Clock className="h-4 w-4" />
        <AlertTitle className="font-bold">
          {held ? "Hidden while it is reviewed" : "Waiting for review"}
        </AlertTitle>
        <AlertDescription className="space-y-1">
          <p>
            {held
              ? "Several members reported this opportunity, so it is hidden until a reviewer looks at it."
              : "Only the poster and the reviewers can see it until it is approved."}
          </p>
          <p className="text-xs">
            Sent {formatDistanceToNow(new Date(opportunity.submittedAt), { addSuffix: true })}
            {isReviewer && review?.openReportsCount
              ? `, ${review.openReportsCount} open ${review.openReportsCount === 1 ? "report" : "reports"}`
              : ""}
          </p>
        </AlertDescription>
      </Alert>
    );
  }

  if (opportunity.status === "rejected") {
    return (
      <Alert variant="destructive">
        <XCircle className="h-4 w-4" />
        <AlertTitle className="font-bold">Not approved</AlertTitle>
        <AlertDescription className="space-y-2">
          {review?.rejectionReason && (
            <p className="whitespace-pre-line">&ldquo;{review.rejectionReason}&rdquo;</p>
          )}
          {opportunity.viewer?.canEdit && (
            <p className="text-xs">Edit it to fix this and it goes back for review.</p>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  if (opportunity.isClosed) {
    return (
      <Alert>
        <Lock className="h-4 w-4" />
        <AlertTitle className="font-bold">This opportunity is closed</AlertTitle>
        <AlertDescription>
          It is no longer taking applications and no longer shows in the list.
        </AlertDescription>
      </Alert>
    );
  }

  return null;
}

// ---------------------------------------------------------------- report

function ReportDialog({
  opportunityId,
  open,
  onOpenChange,
}: {
  opportunityId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const reportOpportunity = useReportOpportunity();
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);

  const needsDetails = reason === "OTHER";

  const submit = async () => {
    setError(null);
    if (reason === "") {
      setError("Please choose what is wrong.");
      return;
    }
    if (needsDetails && details.trim().length < L.reportOtherDetailsMin) {
      setError(`Please tell us a little more (at least ${L.reportOtherDetailsMin} characters).`);
      return;
    }
    try {
      await reportOpportunity.mutateAsync({ opportunityId, reason, details });
      toast.success("Thanks. A reviewer will look at it.");
      onOpenChange(false);
      setReason("");
      setDetails("");
    } catch (err) {
      setError(getErrorMessage(err, "We couldn't send the report. Please try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report this opportunity</DialogTitle>
          <DialogDescription>
            Reports are private. When several members report the same opportunity, it is hidden
            until a reviewer checks it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="report-reason">What is wrong?</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as ReportReason)}>
              <SelectTrigger id="report-reason">
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {REPORT_REASONS.map((item) => (
                  <SelectItem key={item} value={item}>
                    {formatReportReason(item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="report-details">
                Details {needsDetails ? "" : "(optional)"}
              </Label>
              <FieldCounter count={details.length} max={L.reportDetailsMax} />
            </div>
            <Textarea
              id="report-details"
              value={details}
              maxLength={L.reportDetailsMax}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="For example: they asked for a fee to apply."
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={reportOpportunity.isPending} className="font-bold">
            {reportOpportunity.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- reject

function RejectDialog({
  opportunityId,
  open,
  onOpenChange,
}: {
  opportunityId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rejectOpportunity = useRejectOpportunity();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (reason.trim().length < L.rejectionReasonMin) {
      setError(`Please write at least ${L.rejectionReasonMin} characters, so the poster knows what to fix.`);
      return;
    }
    try {
      await rejectOpportunity.mutateAsync({ opportunityId, reason: reason.trim() });
      toast.success("Not approved. The poster can read your reason.");
      onOpenChange(false);
      setReason("");
    } catch (err) {
      setError(getErrorMessage(err, "We couldn't save that. Please try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Don&apos;t approve this opportunity</DialogTitle>
          <DialogDescription>
            It is hidden from everyone but its poster, who reads your reason and can edit it to
            send it back for review.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="reject-reason">Reason for the poster</Label>
            <FieldCounter count={reason.length} max={L.rejectionReasonMax} />
          </div>
          <Textarea
            id="reject-reason"
            value={reason}
            maxLength={L.rejectionReasonMax}
            onChange={(event) => setReason(event.target.value)}
            placeholder="For example: please add the pay and the exact location of the farm."
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={submit}
            disabled={rejectOpportunity.isPending}
            className="font-bold"
          >
            {rejectOpportunity.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Don&apos;t approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- page

export default function OpportunityDetailsPage({ opportunityId }: { opportunityId: string }) {
  const router = useRouter();
  const { data: me } = useMe();
  const handleAuthAction = useAuthAction();
  const { data: opportunity, isLoading, isError, error, refetch } = useOpportunity(opportunityId);
  const deleteOpportunity = useDeleteOpportunity();
  const closeOpportunity = useCloseOpportunity();
  const approveOpportunity = useApproveOpportunity();
  const [reportOpen, setReportOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);

  if (isLoading) {
    return (
      <Page>
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-96 w-full" />
          </div>
          <Skeleton className="h-80 w-full lg:col-span-4" />
        </div>
      </Page>
    );
  }

  if (isError || !opportunity) {
    const notFound = isApiError(error) && error.status === 404;
    return (
      <Page width="narrow">
        <EmptyState
          title={notFound ? "Opportunity not found" : "Couldn't load this opportunity"}
          description={
            notFound
              ? "It may have been removed, or it is still waiting for review."
              : "Check your connection and try again."
          }
          action={
            notFound ? (
              <Button variant="outline" asChild>
                <Link href="/opportunities">Back to opportunities</Link>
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

  const viewer = opportunity.viewer;
  const isOwn = !!me && opportunity.poster?.id === me.id;
  const canEdit = viewer?.canEdit ?? false;
  const canDelete = viewer?.canDelete ?? false;
  const canReview = viewer?.canReview ?? false;
  const canClose = canDelete && opportunity.status === "published" && !opportunity.isClosed;
  const canApprove = canReview && opportunity.status === "pending" && !opportunity.isClosed;
  const canReject = canReview && opportunity.status !== "rejected";
  const canReport = !isOwn && opportunity.status === "published" && !opportunity.isClosed;

  const handleDelete = async () => {
    try {
      await deleteOpportunity.mutateAsync(opportunity.id);
      toast.success("Opportunity deleted.");
      router.push("/opportunities");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't delete it. Please try again."));
    }
  };

  const handleClose = async () => {
    try {
      await closeOpportunity.mutateAsync(opportunity.id);
      toast.success("Closed. It no longer takes applications.");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't close it. Please try again."));
    }
  };

  const handleApprove = async () => {
    try {
      await approveOpportunity.mutateAsync(opportunity.id);
      toast.success("Approved. It is now public.");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't approve it. Please try again."));
    }
  };

  const handleReportClick = () => {
    handleAuthAction(() => {
      if (me && !me.emailVerified) {
        toast.error("Please verify your email to report.", { id: "verify-gate" });
        return;
      }
      setReportOpen(true);
    }, "report this");
  };

  const hasOwnerTools = canEdit || canDelete;

  const actions = (
    <div className="space-y-4">
      {(canApprove || canReject) && (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-bold">Review</p>
          <div className="grid grid-cols-1 gap-2">
            {canApprove && (
              <Button onClick={handleApprove} disabled={approveOpportunity.isPending} className="font-bold">
                {approveOpportunity.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                )}
                Approve and publish
              </Button>
            )}
            {canReject && (
              <Button variant="outline" onClick={() => setRejectOpen(true)} className="font-bold text-destructive">
                <XCircle className="mr-2 h-4 w-4" />
                Don&apos;t approve
              </Button>
            )}
          </div>
        </Card>
      )}

      {hasOwnerTools && (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-bold">{isOwn ? "Your opportunity" : "Manage"}</p>
          <div className="grid grid-cols-1 gap-2">
            {canEdit && (
              <Button asChild variant="outline">
                <Link href={`/opportunities/${opportunity.id}/update`}>Edit</Link>
              </Button>
            )}
            {canClose && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={closeOpportunity.isPending}>
                    Close early
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Stop taking applications?</AlertDialogTitle>
                    <AlertDialogDescription>
                      It leaves the list today. Its page stays readable. You can reopen it later by
                      editing it and picking a new closing date.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleClose}>Close it</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {canDelete && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="text-destructive" disabled={deleteOpportunity.isPending}>
                    Delete
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this opportunity?</AlertDialogTitle>
                    <AlertDialogDescription>
                      It is removed for good, with its logo. You can&apos;t undo this.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={handleDelete}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      {deleteOpportunity.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Delete"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
          {isOwn && !ROLES_THAT_PUBLISH_DIRECTLY.includes(me?.role ?? "") && opportunity.status === "published" && (
            <p className="text-xs text-muted-foreground">
              Editing the details sends it back for review. Changing only the closing date
              doesn&apos;t.
            </p>
          )}
        </Card>
      )}

      {canReport && (
        <div className="flex items-center justify-center">
          {viewer?.hasReported ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Flag className="h-3.5 w-3.5" /> You reported this opportunity
            </p>
          ) : (
            <Button variant="ghost" size="sm" onClick={handleReportClick} className="text-xs text-muted-foreground">
              <AlertTriangle className="mr-1.5 h-3.5 w-3.5" /> Report this opportunity
            </Button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <Page>
      <Link
        href="/opportunities"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        All opportunities
      </Link>

      <OpportunityView
        data={opportunity}
        banner={<StatusBanner opportunity={opportunity} />}
        actions={actions}
      />

      <ReportDialog opportunityId={opportunity.id} open={reportOpen} onOpenChange={setReportOpen} />
      <RejectDialog opportunityId={opportunity.id} open={rejectOpen} onOpenChange={setRejectOpen} />
    </Page>
  );
}

