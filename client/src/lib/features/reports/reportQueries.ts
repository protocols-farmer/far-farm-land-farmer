// src/lib/features/reports/reportQueries.ts
//
// Members report a post, a comment or a profile (server/src/features/reports):
//   POST /posts/:postId/reports
//   POST /comments/:commentId/reports
//   POST /profile/u/:username/reports
// Opportunities have their own (opportunityQueries.useReportOpportunity). Admins handle
// every report in one queue (adminQueries.useReportQueue).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";

export const CONTENT_REPORT_REASONS = [
  "SCAM",
  "SPAM",
  "MISLEADING",
  "OFFENSIVE",
  "HARASSMENT",
  "IMPERSONATION",
  "OTHER",
] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number];

export type ContentReportTarget =
  | { type: "post"; id: string }
  | { type: "comment"; id: string; postId: string }
  | { type: "user"; username: string };

/** The API's limits (server/src/features/reports/reports.types.ts). */
export const CONTENT_REPORT_LIMITS = {
  detailsMax: 1000,
  otherDetailsMin: 10,
} as const;

const reportPath = (target: ContentReportTarget) => {
  if (target.type === "post") return `/posts/${target.id}/reports`;
  if (target.type === "comment") return `/comments/${target.id}/reports`;
  return `/profile/u/${encodeURIComponent(target.username)}/reports`;
};

export const useReportContent = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      target,
      reason,
      details,
    }: {
      target: ContentReportTarget;
      reason: ContentReportReason;
      details: string;
    }) =>
      apiRequest<null>(reportPath(target), {
        method: "POST",
        json: details.trim() === "" ? { reason } : { reason, details: details.trim() },
      }),
    onSuccess: (_data, { target }) => {
      // Several reports hide a post or comment: show the current state.
      if (target.type === "post") queryClient.invalidateQueries({ queryKey: ["posts"] });
      if (target.type === "comment") queryClient.invalidateQueries({ queryKey: ["comments", target.postId] });
    },
  });
};

const REASON_WORDS: Record<ContentReportReason, string> = {
  SCAM: "It looks like a scam",
  SPAM: "Spam or advertising",
  MISLEADING: "Misleading or false",
  OFFENSIVE: "Offensive or hateful",
  HARASSMENT: "Harassment or bullying",
  IMPERSONATION: "Pretending to be someone else",
  OTHER: "Something else",
};
export const formatContentReportReason = (reason: ContentReportReason) => REASON_WORDS[reason];
