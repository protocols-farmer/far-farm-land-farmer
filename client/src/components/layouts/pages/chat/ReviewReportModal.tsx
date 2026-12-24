//src/components/pages/chat/ReviewReportModal.tsx
"use client";

import React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import toast from "react-hot-toast";
import { getErrorMessage } from "@/lib/api/client";

import { useUpdateReportStatus } from "@/lib/features/chat/chatQueries";
import {
  reviewReportSchema,
  ReviewReportFormValues,
} from "@/lib/features/chat/chatSchema";
import { ChatReportStatus } from "@/lib/features/chat/chatTypes";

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

interface ReviewReportModalProps {
  roomId: string;
  reportId: string;
  isOpen: boolean;
  onClose: () => void;
}

export default function ReviewReportModal({
  roomId,
  reportId,
  isOpen,
  onClose,
}: ReviewReportModalProps) {
  const { mutateAsync: updateReportStatus, isPending: isLoading } = useUpdateReportStatus();

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm<ReviewReportFormValues>({
    resolver: zodResolver(reviewReportSchema),
    defaultValues: {
      adminNotes: "",
    },
  });

  const noteText = useWatch({ control, name: "adminNotes" }) || "";

  const onSubmit = async (data: ReviewReportFormValues) => {
    try {
      await updateReportStatus({
        roomId,
        reportId,
        status: ChatReportStatus.REVIEWED,
        adminNotes: data.adminNotes,
      });

      toast.success("Report marked handled.");
      reset();
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, "Failed to update report."));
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
          <DialogTitle>Close report</DialogTitle>
          <DialogDescription>
            Say what you did about it. The note stays on the report for the other
            moderators of this room.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="review-note" className="text-sm font-medium">
              Note
            </label>
            <Textarea
              id="review-note"
              {...register("adminNotes")}
              className="resize-none"
              placeholder="e.g. Deleted the message and gave a 15-minute timeout."
              rows={4}
            />
            <div className="flex items-start justify-between gap-2 text-xs">
              {errors.adminNotes ? (
                <p className="font-medium text-destructive">{errors.adminNotes.message}</p>
              ) : (
                <p className="text-muted-foreground">At least 5 characters.</p>
              )}
              <span
                className={cn(
                  "shrink-0",
                  noteText.length > 500 ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {noteText.length} / 500
              </span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading}>
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Mark handled
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
