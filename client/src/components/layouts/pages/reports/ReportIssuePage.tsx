// src/components/layouts/pages/reports/ReportIssuePage.tsx
//
// Report an issue (POST /issue-reports): a bug or a security problem, with up to 5
// files (screenshots: JPG, PNG, WebP up to 8 MB; logs: .txt, .log, .json up to 1 MB).
// Files are private: only the team can open them. Below, "Your reports"
// (GET /issue-reports/mine) shows where each one is and the team's reply.
// Needs a verified email, like posting. 10 reports a day.
"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { FileText, Loader2, X } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/lib/features/auth/authQueries";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  ISSUE_FILE_ACCEPT,
  ISSUE_IMAGE_TYPES,
  ISSUE_LIMITS as L,
  ISSUE_SEVERITIES,
  ISSUE_TEXT_EXTENSIONS,
  ISSUE_TYPES,
  formatFileSize,
  formatIssueSeverity,
  formatIssueStatus,
  formatIssueType,
  useCreateIssueReport,
  useMyIssueReports,
  type IssueSeverity,
  type IssueType,
  type MyIssueReport,
} from "@/lib/features/issues/issueQueries";
import { cn } from "@/lib/utils";

type Picked = { file: File; preview: string | null };
type Fields = "type" | "severity" | "title" | "description" | "reproductionSteps" | "attachments";

const SEVERITY_HINTS: Record<IssueSeverity, string> = {
  low: "Low: a small annoyance",
  medium: "Medium: something doesn't work, there is a way around it",
  high: "High: something important doesn't work",
  critical: "Critical: data at risk or the site unusable",
};

/** A problem with a picked file, or null. The API checks the bytes again. */
const fileProblem = (file: File): string | null => {
  const name = file.name.toLowerCase();
  if (ISSUE_IMAGE_TYPES.includes(file.type)) {
    return file.size > L.imageMaxBytes ? `${file.name} is larger than 8 MB.` : null;
  }
  if (ISSUE_TEXT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return file.size > L.textMaxBytes ? `${file.name} is larger than 1 MB.` : null;
  }
  return `${file.name}: please attach a JPG, PNG or WebP image, or a .txt, .log or .json file.`;
};

export default function ReportIssuePage() {
  const { data: me, isLoading } = useMe();

  if (isLoading) {
    return (
      <Page width="narrow">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-96 w-full" />
      </Page>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader
        title="Report an issue"
        description="Found a bug or a security problem? Tell us what happened. Only the team sees your report and files."
      />
      {!me ? (
        <EmptyState
          title="Please log in to send a report"
          description="So we can tell you when it's fixed."
          action={
            <Button asChild>
              <Link href="/login?callbackUrl=/report-issue">Log in</Link>
            </Button>
          }
        />
      ) : !me.emailVerified ? (
        <EmptyState
          title="Please verify your email first"
          description="We send the answer to your report by email."
          action={
            <Button asChild variant="outline">
              <Link href="/settings">Go to settings</Link>
            </Button>
          }
        />
      ) : (
        <>
          <ReportForm />
          <MyReports />
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- the form

function ReportForm() {
  const create = useCreateIssueReport();
  const fileInput = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<IssueType>("bug");
  const [severity, setSeverity] = useState<IssueSeverity>("medium");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState("");
  const [picked, setPickedState] = useState<Picked[]>([]);
  const [errors, setErrors] = useState<Partial<Record<Fields, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Image previews are object URLs: free them when the page goes. The ref follows the
  // list so the cleanup sees the latest one.
  const pickedRef = useRef<Picked[]>([]);
  const setPicked = (next: Picked[]) => {
    pickedRef.current = next;
    setPickedState(next);
  };
  useEffect(
    () => () => {
      for (const item of pickedRef.current) if (item.preview) URL.revokeObjectURL(item.preview);
    },
    [],
  );

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...picked];
    let problem: string | null = null;
    for (const file of Array.from(list)) {
      if (next.length >= L.filesMax) {
        problem = `You can attach at most ${L.filesMax} files.`;
        break;
      }
      const fileError = fileProblem(file);
      if (fileError) {
        problem = fileError;
        continue;
      }
      next.push({ file, preview: ISSUE_IMAGE_TYPES.includes(file.type) ? URL.createObjectURL(file) : null });
    }
    setPicked(next);
    setErrors((current) => ({ ...current, attachments: problem ?? undefined }));
    if (fileInput.current) fileInput.current.value = "";
  };

  const removeFile = (index: number) => {
    const item = picked[index];
    if (item?.preview) URL.revokeObjectURL(item.preview);
    setPicked(picked.filter((_, i) => i !== index));
  };

  const validate = () => {
    const found: Partial<Record<Fields, string>> = {};
    const t = title.trim();
    const d = description.trim();
    const s = steps.trim();
    if (t.length < L.titleMin) found.title = `Please write at least ${L.titleMin} characters.`;
    if (d.length < L.descriptionMin) found.description = `Please write at least ${L.descriptionMin} characters.`;
    if (s !== "" && s.length < L.stepsMin) found.reproductionSteps = `Please write at least ${L.stepsMin} characters, or leave it empty.`;
    return found;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await create.mutateAsync({
        type,
        severity,
        title,
        description,
        reproductionSteps: steps,
        files: picked.map((item) => item.file),
      });
      toast.success("Thanks! The team will look at it. You'll get an email when it's handled.");
      for (const item of picked) if (item.preview) URL.revokeObjectURL(item.preview);
      setTitle("");
      setDescription("");
      setSteps("");
      setPicked([]);
      setType("bug");
      setSeverity("medium");
    } catch (err) {
      if (isApiError(err) && Object.keys(err.fields).length > 0) {
        const fromApi: Partial<Record<Fields, string>> = {};
        for (const [key, messages] of Object.entries(err.fields)) {
          if (messages?.[0]) fromApi[key as Fields] = messages[0];
        }
        setErrors(fromApi);
      }
      setFormError(getErrorMessage(err, "We couldn't send your report. Please try again."));
    }
  };

  const fieldError = (name: Fields) =>
    errors[name] ? <p className="text-xs font-medium text-destructive">{errors[name]}</p> : null;

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={submit} className="space-y-6" noValidate>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="issue-type">What kind</Label>
              <Select value={type} onValueChange={(value) => setType(value as IssueType)}>
                <SelectTrigger id="issue-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ISSUE_TYPES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {formatIssueType(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="issue-severity">How serious</Label>
              <Select value={severity} onValueChange={(value) => setSeverity(value as IssueSeverity)}>
                <SelectTrigger
                  id="issue-severity"
                  className="w-full [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ISSUE_SEVERITIES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {SEVERITY_HINTS[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {type === "vulnerability" && (
            <p className="border-l-2 border-destructive pl-3 text-sm text-muted-foreground">
              Thank you for reporting it here and not in public. Please don&apos;t test it on other members&apos; accounts.
            </p>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="issue-title">Summary</Label>
              <FieldCounter count={title.length} max={L.titleMax} />
            </div>
            <Input
              id="issue-title"
              value={title}
              maxLength={L.titleMax}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. The feed goes blank after scrolling"
              className={cn(errors.title && "border-destructive")}
            />
            {fieldError("title")}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="issue-description">What happened</Label>
              <FieldCounter count={description.length} max={L.descriptionMax} />
            </div>
            <Textarea
              id="issue-description"
              value={description}
              maxLength={L.descriptionMax}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What you expected, and what happened instead."
              className={cn("min-h-32", errors.description && "border-destructive")}
            />
            {fieldError("description")}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="issue-steps">
                Steps to reproduce <span className="text-xs font-normal text-muted-foreground">(optional)</span>
              </Label>
              <FieldCounter count={steps.length} max={L.stepsMax} />
            </div>
            <Textarea
              id="issue-steps"
              value={steps}
              maxLength={L.stepsMax}
              onChange={(event) => setSteps(event.target.value)}
              placeholder={"1. Open the feed\n2. Scroll down fast\n3. ..."}
              className={cn("min-h-28", errors.reproductionSteps && "border-destructive")}
            />
            {fieldError("reproductionSteps")}
          </div>

          <div className="space-y-2">
            <Label htmlFor="issue-files">
              Files <span className="text-xs font-normal text-muted-foreground">(optional, up to {L.filesMax})</span>
            </Label>
            <input
              ref={fileInput}
              id="issue-files"
              type="file"
              multiple
              accept={ISSUE_FILE_ACCEPT}
              onChange={(event) => addFiles(event.target.files)}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInput.current?.click()}
              disabled={picked.length >= L.filesMax}
              className="w-full border-dashed"
            >
              Add screenshots or logs
            </Button>
            <p className="text-xs text-muted-foreground">
              Images: JPG, PNG or WebP up to 8 MB. Logs: .txt, .log or .json up to 1 MB. Please remove passwords and personal details first.
            </p>
            {picked.length > 0 && (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {picked.map((item, index) => (
                  <li key={`${item.file.name}-${index}`} className="relative border p-2 text-xs">
                    {item.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element -- a local blob preview
                      <img src={item.preview} alt="" className="h-20 w-full object-cover" />
                    ) : (
                      <div className="flex h-20 items-center justify-center bg-muted">
                        <FileText className="h-6 w-6 text-muted-foreground" />
                      </div>
                    )}
                    <p className="mt-1 truncate">{item.file.name}</p>
                    <p className="text-muted-foreground">{formatFileSize(item.file.size)}</p>
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      className="absolute right-1 top-1 bg-background p-1 hover:text-destructive"
                      aria-label={`Remove ${item.file.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {fieldError("attachments")}
          </div>

          {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}

          <Button type="submit" disabled={create.isPending} className="w-full font-bold">
            {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {create.isPending ? "Sending..." : "Send report"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- your reports

function MyReports() {
  const list = useMyIssueReports(true);
  const reports = list.data?.pages.flatMap((page) => page.reports) ?? [];

  if (list.isLoading) return <Skeleton className="h-32 w-full" />;
  if (list.isError) {
    return (
      <EmptyState
        title="We couldn't load your reports"
        description={getErrorMessage(list.error)}
        action={
          <Button variant="outline" onClick={() => list.refetch()}>
            Try again
          </Button>
        }
      />
    );
  }
  if (reports.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your reports</CardTitle>
        <CardDescription>Newest first. When the team handles one, its answer shows here.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {reports.map((report) => (
            <MyReportRow key={report.id} report={report} />
          ))}
        </ul>
        {list.hasNextPage && (
          <div className="flex flex-col items-center gap-2 pt-4">
            {list.isFetchNextPageError && (
              <p className="text-xs font-bold text-destructive/70">Couldn&apos;t load more.</p>
            )}
            <Button variant="outline" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
              {list.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {list.isFetchingNextPage ? "Loading..." : list.isFetchNextPageError ? "Try again" : "Load more"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MyReportRow({ report }: { report: MyIssueReport }) {
  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{report.title}</span>
        <Badge variant={report.status === "fixed" ? "default" : "outline"}>{formatIssueStatus(report.status)}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatIssueType(report.type)}, {formatIssueSeverity(report.severity)},{" "}
        {new Date(report.createdAt).toLocaleDateString()}
        {report.attachments.length > 0 &&
          `, ${report.attachments.length} ${report.attachments.length === 1 ? "file" : "files"}`}
      </p>
      {report.reply && (
        <p className="whitespace-pre-line border-l-2 border-primary pl-3">
          <span className="font-semibold">The team: </span>
          {report.reply}
        </p>
      )}
    </li>
  );
}
