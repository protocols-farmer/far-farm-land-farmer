// src/components/shared/ReportContentDialog.tsx
//
// "Report" on a post, a comment or a profile (reportQueries.useReportContent). Reports
// are private. Three reports from different members hide a post or comment until an
// admin looks; profiles are only ever looked at by an admin.
"use client";

import React, { useState } from "react";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";

import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  CONTENT_REPORT_LIMITS as L,
  CONTENT_REPORT_REASONS,
  formatContentReportReason,
  useReportContent,
  type ContentReportReason,
  type ContentReportTarget,
} from "@/lib/features/reports/reportQueries";

const WHAT: Record<ContentReportTarget["type"], string> = {
  post: "post",
  comment: "comment",
  user: "profile",
};

export default function ReportContentDialog({
  target,
  open,
  onOpenChange,
}: {
  target: ContentReportTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const report = useReportContent();
  const [reason, setReason] = useState<ContentReportReason | "">("");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const what = WHAT[target.type];

  const needsDetails = reason === "OTHER";

  const close = (next: boolean) => {
    if (!next) {
      setReason("");
      setDetails("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    setError(null);
    if (reason === "") {
      setError("Please choose what is wrong.");
      return;
    }
    if (needsDetails && details.trim().length < L.otherDetailsMin) {
      setError(`Please tell us a little more (at least ${L.otherDetailsMin} characters).`);
      return;
    }
    try {
      await report.mutateAsync({ target, reason, details });
      toast.success("Thanks. A moderator will look at it.");
      close(false);
    } catch (err) {
      if (isApiError(err) && err.code === "ALREADY_REPORTED") {
        toast(err.message);
        close(false);
        return;
      }
      setError(getErrorMessage(err, "We couldn't send the report. Please try again."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report this {what}</DialogTitle>
          <DialogDescription>
            Reports are private: the author doesn&apos;t see who reported.
            {target.type !== "user" && ` When several members report the same ${what}, it is hidden until a moderator checks it.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="content-report-reason">What is wrong?</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as ContentReportReason)}>
              <SelectTrigger id="content-report-reason">
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {CONTENT_REPORT_REASONS.map((item) => (
                  <SelectItem key={item} value={item}>
                    {formatContentReportReason(item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="content-report-details">Details {needsDetails ? "" : "(optional)"}</Label>
              <FieldCounter count={details.length} max={L.detailsMax} />
            </div>
            <Textarea
              id="content-report-details"
              value={details}
              maxLength={L.detailsMax}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="Anything that helps the moderator."
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={report.isPending} className="font-bold">
            {report.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
