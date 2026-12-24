//src/components/pages/chat/ReportAnomalyModal.tsx
"use client";

import React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";

import { useSubmitReport } from "@/lib/features/chat/chatQueries";
import {
  reportAnomalySchema,
  ReportAnomalyFormValues,
} from "@/lib/features/chat/chatSchema";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface ReportAnomalyModalProps {
  roomId: string;
  isOpen: boolean;
  onClose: () => void;
  prefillOffenderId?: string;
  prefillMessageId?: string;
  /** Shown so people see what they're reporting. */
  messagePreview?: string;
  offenderUsername?: string;
}

export default function ReportAnomalyModal({
  roomId,
  isOpen,
  onClose,
  prefillOffenderId = "",
  prefillMessageId = "",
  messagePreview,
  offenderUsername,
}: ReportAnomalyModalProps) {
  const { mutateAsync: submitReport, isPending: isLoading } = useSubmitReport();

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm<ReportAnomalyFormValues>({
    resolver: zodResolver(reportAnomalySchema),

    values: {
      offenderId: prefillOffenderId,
      messageId: prefillMessageId,
      reason: "",
    },
  });

  const reasonText = useWatch({ control, name: "reason" }) || "";

  const onSubmit = async (data: ReportAnomalyFormValues) => {
    try {
      await submitReport({
        roomId,
        offenderId: data.offenderId,
        messageId: data.messageId,
        reason: data.reason,
      });

      toast.success("Report sent to the moderators.");
      reset();
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Couldn't send the report."));
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
          reset();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report message</DialogTitle>
          <DialogDescription>
            Your report goes to this room&apos;s moderators. For anything serious, like
            threats or abuse across the site, use the site&apos;s report instead.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          {/* Who and what is reported come from the message, not from typing. */}
          <input type="hidden" {...register("offenderId")} />
          <input type="hidden" {...register("messageId")} />

          {messagePreview !== undefined && (
            <div className="border-l-2 border-border bg-muted/30 px-3 py-2 text-sm">
              <p className="text-xs font-medium text-muted-foreground">
                {offenderUsername ? `@${offenderUsername}` : "Message"}
              </p>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words">
                {messagePreview || "Files"}
              </p>
            </div>
          )}

          <div className="space-y-2">
            <label htmlFor="report-reason" className="text-sm font-medium">
              What&apos;s wrong with it?
            </label>
            <Textarea
              id="report-reason"
              {...register("reason")}
              className="resize-none"
              placeholder="e.g. Spamming the same link in every conversation."
              rows={4}
            />
            <div className="flex items-start justify-between gap-2 text-xs">
              {errors.reason ? (
                <p className="font-medium text-destructive">{errors.reason.message}</p>
              ) : (
                <p className="text-muted-foreground">At least 10 characters.</p>
              )}
              <span
                className={cn(
                  "shrink-0",
                  reasonText.length > 500 ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {reasonText.length} / 500
              </span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send report
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
