// src/components/layouts/pages/admin/issues/IssueDetails.tsx
//
// Admin > Issue reports > one report (GET /admin/issue-reports/:id): what the member
// wrote, their browser, the files, and the team's handling (PATCH):
//   status and severity; internal notes (never shown to the reporter, never copied to
//   the moderation log); a reply, only with "fixed" or "closed" (the reporter reads it
//   and gets it by email). Reopening clears the reply.
// Files open in a new tab: images through a private link that lasts 10 minutes, text
// files as a download. Delete (spam, duplicates) needs a reason.
"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { FileText, Image as ImageIcon, Loader2 } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  ISSUE_LIMITS as L,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  formatFileSize,
  formatIssueSeverity,
  formatIssueStatus,
  formatIssueType,
  openIssueAttachment,
  useAdminIssueReport,
  useDeleteIssueReport,
  useUpdateIssueReport,
  type AdminIssueReportDetail,
  type IssueReportChanges,
  type IssueSeverity,
  type IssueStatus,
} from "@/lib/features/issues/issueQueries";
import { PersonLink, ReasonDialog, formatDateTime, timeAgo } from "../shared/AdminBits";
import { severityVariant } from "./IssueManagement";

export default function IssueDetails({ id }: { id: string }) {
  const { data: report, isLoading, isError, error, refetch } = useAdminIssueReport(id);

  if (isLoading) {
    return (
      <Page>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </Page>
    );
  }

  if (isError || !report) {
    return (
      <Page>
        <EmptyState
          title="We couldn't load this report"
          description={getErrorMessage(error)}
          action={
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => refetch()}>
                Try again
              </Button>
              <Button asChild variant="ghost">
                <Link href="/admin/issues">All issue reports</Link>
              </Button>
            </div>
          }
        />
      </Page>
    );
  }

  return <IssueView report={report} />;
}

function IssueView({ report }: { report: AdminIssueReportDetail }) {
  const router = useRouter();
  const deleteReport = useDeleteIssueReport();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  const openFile = async (attachmentId: string) => {
    const attachment = report.attachments.find((item) => item.id === attachmentId);
    if (!attachment) return;
    setOpening(attachmentId);
    try {
      await openIssueAttachment(report.id, attachment);
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't open the file."));
    } finally {
      setOpening(null);
    }
  };

  return (
    <Page>
      <PageHeader
        back={{ href: "/admin/issues", label: "Issue reports" }}
        eyebrow={formatIssueType(report.type)}
        title={report.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={severityVariant(report.severity)}>{formatIssueSeverity(report.severity)}</Badge>
            <Badge variant="outline">{formatIssueStatus(report.status)}</Badge>
            from <PersonLink person={report.reporter} />, {timeAgo(report.createdAt)}
          </span>
        }
        actions={
          <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">What happened</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line break-words text-sm">{report.description}</p>
            </CardContent>
          </Card>

          {report.reproductionSteps && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Steps to reproduce</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="whitespace-pre-line break-words text-sm">{report.reproductionSteps}</p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Files</CardTitle>
            </CardHeader>
            <CardContent>
              {report.attachments.length === 0 ? (
                <p className="text-sm text-muted-foreground">None.</p>
              ) : (
                <ul className="space-y-2">
                  {report.attachments.map((attachment) => (
                    <li key={attachment.id}>
                      <button
                        type="button"
                        onClick={() => openFile(attachment.id)}
                        disabled={opening !== null}
                        className="flex w-full items-center gap-3 border p-3 text-left text-sm hover:bg-accent"
                      >
                        {opening === attachment.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : attachment.kind === "image" ? (
                          <ImageIcon className="h-4 w-4" />
                        ) : (
                          <FileText className="h-4 w-4" />
                        )}
                        <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
                        <span className="text-xs text-muted-foreground">{formatFileSize(attachment.sizeBytes)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                Images open through a private link that works for 10 minutes. Text files download; open them in an editor, not a browser.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reporter&apos;s browser</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="break-all font-mono text-xs text-muted-foreground">{report.userAgent ?? "Not sent."}</p>
            </CardContent>
          </Card>
        </div>

        {/* Remounted when the report changes (a save, or another admin's after a refetch):
            the form starts again from what is saved. */}
        <HandlingCard key={report.updatedAt} report={report} />
      </div>

      <ReasonDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this report"
        description="For spam or duplicates. The report and its files are deleted for good; the reporter isn't told. Kept in the moderation log with your reason."
        confirmLabel="Delete"
        destructive
        onConfirm={async (reason) => {
          await deleteReport.mutateAsync({ id: report.id, reason });
          toast.success("Report deleted.");
          router.push("/admin/issues");
        }}
      />
    </Page>
  );
}

function HandlingCard({ report }: { report: AdminIssueReportDetail }) {
  const update = useUpdateIssueReport(report.id);
  const [status, setStatus] = useState<IssueStatus>(report.status);
  const [severity, setSeverity] = useState<IssueSeverity>(report.severity);
  const [notes, setNotes] = useState(report.adminNotes ?? "");
  const [reply, setReply] = useState(report.reply ?? "");
  const [error, setError] = useState<string | null>(null);

  const handled = status === "fixed" || status === "dismissed";
  const changes: IssueReportChanges = {};
  if (status !== report.status) changes.status = status;
  if (severity !== report.severity) changes.severity = severity;
  if (notes.trim() !== (report.adminNotes ?? "")) changes.adminNotes = notes.trim();
  // Reopening clears the reply on the server; don't send one then.
  if (handled && reply.trim() !== (report.reply ?? "")) changes.reply = reply.trim();
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    setError(null);
    try {
      await update.mutateAsync(changes);
      if (changes.status === "fixed" || changes.status === "dismissed") {
        toast.success("Saved. The reporter gets an email.");
      } else {
        toast.success("Saved.");
      }
    } catch (err) {
      const field = isApiError(err) ? (err.fields.reply?.[0] ?? err.fields.adminNotes?.[0] ?? null) : null;
      setError(field ?? getErrorMessage(err, "We couldn't save the changes."));
    }
  };

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="text-base">Handling</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="issue-status">Status</Label>
          <Select value={status} onValueChange={(value) => setStatus(value as IssueStatus)}>
            <SelectTrigger id="issue-status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ISSUE_STATUSES.map((item) => (
                <SelectItem key={item} value={item}>
                  {formatIssueStatus(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="issue-severity">Severity</Label>
          <Select value={severity} onValueChange={(value) => setSeverity(value as IssueSeverity)}>
            <SelectTrigger id="issue-severity">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ISSUE_SEVERITIES.map((item) => (
                <SelectItem key={item} value={item}>
                  {formatIssueSeverity(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="issue-notes">Internal notes</Label>
            <FieldCounter count={notes.length} max={L.notesMax} />
          </div>
          <Textarea
            id="issue-notes"
            value={notes}
            maxLength={L.notesMax}
            onChange={(event) => setNotes(event.target.value)}
            rows={5}
            placeholder="Only admins see these. Not copied to the moderation log."
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="issue-reply" className={handled ? "" : "opacity-50"}>
              Reply to the reporter <span className="text-xs font-normal text-muted-foreground">(optional)</span>
            </Label>
            <FieldCounter count={reply.length} max={L.replyMax} />
          </div>
          <Textarea
            id="issue-reply"
            value={reply}
            maxLength={L.replyMax}
            onChange={(event) => setReply(event.target.value)}
            rows={4}
            disabled={!handled}
            placeholder={handled ? "They read this on their report and by email." : "Choose Fixed or Closed to reply."}
          />
        </div>
        {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        <Button onClick={save} disabled={!dirty || update.isPending} className="w-full font-bold">
          {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save
        </Button>
        {report.handledAt && (
          <p className="text-xs text-muted-foreground">
            Handled {formatDateTime(report.handledAt)}
            {report.handledBy && (
              <>
                {" "}
                by <PersonLink person={report.handledBy} />
              </>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
