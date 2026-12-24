//src/components/pages/chat/AdminCommandCenter.tsx
"use client";

import React, { useEffect, useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";
import toast from "react-hot-toast";
import { isApiError } from "@/lib/api/client";
import { Loader2, MessageSquareText, Search, Trash2, Unlock } from "lucide-react";

import { useChatStore } from "@/lib/stores/chatStore";
import { useMe } from "@/lib/features/auth/authQueries";
import {
  useRoomReports,
  useRoomSanctions,
  useUpdateReportStatus,
} from "@/lib/features/chat/chatQueries";
import {
  WsClientAction,
  ChatReportStatus,
  type ChatReport,
} from "@/lib/features/chat/chatTypes";
import { canDo } from "@/lib/features/chat/chatPermissions";
import { useChatWebSocket } from "@/hooks/useChatWebSocket";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn, formatLabel } from "@/lib/utils";
import ActivityLog from "./ActivityLog";
import ReviewReportModal from "./ReviewReportModal";

type PanelTab = "ACTIVE" | "HISTORY" | "REPORTS";

interface AdminCommandCenterProps {
  roomId: string;
  /** Back to the chat, scrolled to this message and highlighted. */
  onJumpToMessage: (messageId: string) => void;
}

const REPORT_STATUS_TEXT: Record<ChatReportStatus, string> = {
  [ChatReportStatus.PENDING]: "Open",
  [ChatReportStatus.REVIEWED]: "Handled",
  [ChatReportStatus.DISMISSED]: "Dismissed",
};

/**
 * The room's moderation panel, for its moderators only:
 * - Active: bans and timeouts in force now, with a way to remove them.
 * - History: kicks, and bans and timeouts that were removed or ran out.
 * - Reports: messages members reported. This room's moderators handle them; site
 *   admins don't see chat reports (serious cases go through the site's own report).
 */
export default function AdminCommandCenter({ roomId, onJumpToMessage }: AdminCommandCenterProps) {
  const { data: currentUser } = useMe();
  const roomRoster = useChatStore((state) => state.roomRoster);
  const { sendWebSocketMessage } = useChatWebSocket(!!currentUser);
  const me = roomRoster.find((m) => m.id === currentUser?.id) ?? null;

  const [activeTab, setActiveTab] = useState<PanelTab>("ACTIVE");
  const [searchQuery, setSearchQuery] = useState("");
  const [sanctionsPage, setSanctionsPage] = useState(1);
  const [reportsPage, setReportsPage] = useState(1);
  const [reviewingReportId, setReviewingReportId] = useState<string | null>(null);
  // The sanction being removed, and the list as it was then: its button spins until
  // the list changes (the removal went through) or the server doesn't answer.
  const [removing, setRemoving] = useState<{ userId: string; listAtStart: unknown } | null>(null);
  // Messages deleted from here, so their report shows it right away.
  const [deletedMessageIds, setDeletedMessageIds] = useState<Set<string>>(new Set());

  // Timeouts end on their own: re-check every few seconds which ones are over.
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setCurrentTime(Date.now()), 5000);
    return () => clearInterval(interval);
  }, []);

  const { data: sanctionsData, isFetching: fetchingSanctions } = useRoomSanctions({
    roomId,
    page: sanctionsPage,
    limit: 20,
  });

  const {
    data: reportsData,
    isFetching: fetchingReports,
    isError: isReportsError,
    refetch: refetchReports,
  } = useRoomReports({ roomId, page: reportsPage, limit: 20 });

  const { mutateAsync: updateReportStatus, isPending: isUpdatingReport } = useUpdateReportStatus();

  const removingUserId =
    removing && removing.listAtStart === sanctionsData ? removing.userId : null;

  useEffect(() => {
    if (!removingUserId) return;
    const fallback = setTimeout(() => {
      setRemoving(null);
      toast.error("The server didn't respond.");
    }, 5000);
    return () => clearTimeout(fallback);
  }, [removingUserId]);

  const search = searchQuery.trim().toLowerCase();
  const matchesSearch = (username: string) => username.toLowerCase().includes(search);
  const isOver = (s: { type: string; status: string; expiresAt?: string | null }) =>
    s.type === "KICK" ||
    s.status !== "ACTIVE" ||
    (s.type === "TIMEOUT" && !!s.expiresAt && new Date(s.expiresAt).getTime() < currentTime);

  const sanctions = sanctionsData?.data ?? [];
  const activeSanctions = sanctions.filter((s) => !isOver(s) && matchesSearch(s.targetUser.username));

  const reports = reportsData?.data ?? [];
  const openReportCount = reports.filter((r) => r.status === ChatReportStatus.PENDING).length;

  const removeSanction = (targetUserId: string, type: "BAN" | "TIMEOUT") => {
    setRemoving({ userId: targetUserId, listAtStart: sanctionsData });
    sendWebSocketMessage(WsClientAction.MOD_ACTION, roomId, {
      targetUserId,
      actionType: type === "BAN" ? "UNBAN" : "UNTIMEOUT",
      reason: "Removed from the moderation panel.",
    });
  };

  const dismissReport = async (reportId: string) => {
    try {
      await updateReportStatus({ roomId, reportId, status: ChatReportStatus.DISMISSED });
      toast.success("Report dismissed.");
    } catch (error) {
      const message = (isApiError(error) ? error.message : undefined);
      toast.error(message ?? "Couldn't update the report.");
    }
  };

  const deleteReportedMessage = (messageId: string) => {
    sendWebSocketMessage(WsClientAction.DELETE_MESSAGE, roomId, { messageId });
    setDeletedMessageIds((current) => new Set(current).add(messageId));
    toast.success("Message deleted.");
  };

  const tabs: { id: PanelTab; label: string; count?: number }[] = [
    { id: "ACTIVE", label: "Active" },
    { id: "HISTORY", label: "History" },
    { id: "REPORTS", label: "Reports", count: openReportCount },
  ];

  const sanctionPager = sanctionsData?.meta && sanctionsData.meta.totalPages > 1 && (
    <Pager
      page={sanctionsData.meta.currentPage}
      totalPages={sanctionsData.meta.totalPages}
      isFetching={fetchingSanctions}
      onPrevious={() => setSanctionsPage((p) => Math.max(1, p - 1))}
      onNext={() => setSanctionsPage((p) => p + 1)}
    />
  );

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background sm:m-4 sm:border sm:border-border">
      <div className="flex shrink-0 flex-col border-b border-border bg-muted/30">
        <div className="flex gap-2 overflow-x-auto p-2" role="tablist" aria-label="Moderation">
          {tabs.map((tab) => (
            <Button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              variant={activeTab === tab.id ? "default" : "ghost"}
              size="sm"
              onClick={() => setActiveTab(tab.id)}
              className="shrink-0 gap-2 text-xs font-bold"
            >
              {tab.label}
              {!!tab.count && (
                <span
                  className={cn(
                    "min-w-5 px-1.5 text-[11px] leading-5",
                    activeTab === tab.id ? "bg-primary-foreground/20" : "bg-primary/15 text-primary",
                  )}
                >
                  {tab.count}
                </span>
              )}
            </Button>
          ))}
        </div>

        {activeTab === "ACTIVE" && (
          <div className="relative flex items-center border-t border-border/50 p-2">
            <Search className="absolute left-4 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by username..."
              className="h-8 bg-background/50 pl-9 text-base md:text-xs"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 scrollbar-thin scrollbar-thumb-muted">
        {/* ---------------------------------------------------------- Active */}
        {activeTab === "ACTIVE" &&
          (fetchingSanctions && !sanctionsData ? (
            <PanelLoader />
          ) : (
            <div className="space-y-3">
              {activeSanctions.length === 0 ? (
                <EmptyState
                  title={search ? "No one matches that name." : "No active bans or timeouts."}
                />
              ) : (
                activeSanctions.map((sanction) => (
                  <div
                    key={sanction.id}
                    className="flex flex-col justify-between gap-3 border border-border bg-card p-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar
                        username={sanction.targetUser.username}
                        image={sanction.targetUser.profileImage}
                      />
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold">{sanction.targetUser.username}</span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-xs",
                              sanction.type === "BAN"
                                ? "border-destructive/50 text-destructive"
                                : "border-amber-500/50 text-amber-500",
                            )}
                          >
                            {formatLabel(sanction.type)}
                          </Badge>
                          {sanction.type === "TIMEOUT" && sanction.expiresAt && (
                            <span className="text-xs text-muted-foreground">
                              ends in {formatDistanceToNowStrict(new Date(sanction.expiresAt))}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          &ldquo;{sanction.reason}&rdquo;, by @{sanction.moderator.username}
                        </p>
                      </div>
                    </div>
                    {sanction.type !== "KICK" &&
                      canDo(me, sanction.type === "BAN" ? "UNBAN" : "UNTIMEOUT") && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={removingUserId === sanction.targetUser.id}
                          onClick={() =>
                            removeSanction(sanction.targetUser.id, sanction.type as "BAN" | "TIMEOUT")
                          }
                          className="h-8 w-full shrink-0 text-xs font-bold sm:w-auto"
                        >
                          {removingUserId === sanction.targetUser.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <Unlock className="mr-2 h-4 w-4" />
                              Remove {sanction.type === "BAN" ? "ban" : "timeout"}
                            </>
                          )}
                        </Button>
                      )}
                  </div>
                ))
              )}
              {sanctionPager}
            </div>
          ))}

        {/* --------------------------------------------------------- History */}
        {/* Everything that happened in the room, for every moderator (ActivityLog.tsx). */}
        {activeTab === "HISTORY" && <ActivityLog roomId={roomId} />}

        {/* --------------------------------------------------------- Reports */}
        {activeTab === "REPORTS" &&
          (fetchingReports && !reportsData ? (
            <PanelLoader />
          ) : isReportsError ? (
            <div className="flex flex-col items-center justify-center gap-3 border border-dashed border-border p-8 text-center">
              <p className="text-sm font-bold">Couldn&apos;t load the reports.</p>
              <Button variant="outline" size="sm" onClick={() => refetchReports()}>
                Try again
              </Button>
            </div>
          ) : reports.length === 0 ? (
            <EmptyState
              title="No reports."
              hint="When members report a message in this room, it shows up here."
            />
          ) : (
            <div className="space-y-3">
              {reports.map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                  isMessageDeleted={
                    !!report.message.isDeleted || deletedMessageIds.has(report.message.id)
                  }
                  canDeleteMessage={canDo(me, "DELETE_MESSAGE")}
                  isUpdating={isUpdatingReport}
                  onJump={() => onJumpToMessage(report.message.id)}
                  onDelete={() => deleteReportedMessage(report.message.id)}
                  onDismiss={() => dismissReport(report.id)}
                  onHandle={() => setReviewingReportId(report.id)}
                />
              ))}
              {reportsData?.meta && reportsData.meta.totalPages > 1 && (
                <Pager
                  page={reportsData.meta.currentPage}
                  totalPages={reportsData.meta.totalPages}
                  isFetching={fetchingReports}
                  onPrevious={() => setReportsPage((p) => Math.max(1, p - 1))}
                  onNext={() => setReportsPage((p) => p + 1)}
                />
              )}
            </div>
          ))}
      </div>

      {reviewingReportId && (
        <ReviewReportModal
          roomId={roomId}
          reportId={reviewingReportId}
          isOpen
          onClose={() => setReviewingReportId(null)}
        />
      )}
    </div>
  );
}

interface ReportCardProps {
  report: ChatReport;
  isMessageDeleted: boolean;
  canDeleteMessage: boolean;
  isUpdating: boolean;
  onJump: () => void;
  onDelete: () => void;
  onDismiss: () => void;
  onHandle: () => void;
}

function ReportCard({
  report,
  isMessageDeleted,
  canDeleteMessage,
  isUpdating,
  onJump,
  onDelete,
  onDismiss,
  onHandle,
}: ReportCardProps) {
  const isOpen = report.status === ChatReportStatus.PENDING;

  return (
    <div
      className={cn(
        "flex flex-col gap-3 border bg-card p-4",
        isOpen ? "border-primary/40" : "border-border/60 opacity-80",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm">
          <span className="font-bold">@{report.offender.username}</span>
          <span className="text-muted-foreground">
            {" "}
            reported by @{report.reporter.username},{" "}
            {formatDistanceToNowStrict(new Date(report.createdAt))} ago
          </span>
        </p>
        <Badge
          variant="outline"
          className={cn("shrink-0 text-xs", isOpen && "border-primary/50 text-primary")}
        >
          {REPORT_STATUS_TEXT[report.status]}
        </Badge>
      </div>

      <div className="border-l-2 border-border bg-muted/30 px-3 py-2 text-sm">
        {isMessageDeleted ? (
          <span className="italic text-muted-foreground">Message deleted</span>
        ) : (
          <span className="line-clamp-4 whitespace-pre-wrap break-words">
            {report.message.content || "Files"}
          </span>
        )}
      </div>

      <p className="text-sm">
        <span className="text-xs font-medium text-muted-foreground">Reason: </span>
        {report.reason}
      </p>

      {report.status === ChatReportStatus.REVIEWED && report.adminNotes && (
        <p className="border-l-2 border-primary/50 pl-3 text-xs text-muted-foreground">
          Handled by @{report.reviewer?.username ?? "a moderator"}: {report.adminNotes}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {!isMessageDeleted && (
          <Button size="sm" variant="ghost" onClick={onJump} className="mr-auto text-xs">
            <MessageSquareText className="mr-2 h-4 w-4" />
            Jump to message
          </Button>
        )}
        {isOpen && (
          <>
            {canDeleteMessage && !isMessageDeleted && (
              <Button
                size="sm"
                variant="outline"
                onClick={onDelete}
                className="text-xs text-destructive hover:text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete message
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={isUpdating} onClick={onDismiss} className="text-xs">
              Dismiss
            </Button>
            <Button size="sm" disabled={isUpdating} onClick={onHandle} className="text-xs">
              Mark handled
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function UserAvatar({ username, image }: { username: string; image?: string | null }) {
  return (
    <Avatar className="h-8 w-8">
      <AvatarImage src={image || undefined} />
      <AvatarFallback className="bg-muted text-xs font-bold">
        {username.slice(0, 2).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

function PanelLoader() {
  return (
    <div className="flex justify-center p-8">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
    </div>
  );
}

function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="border border-dashed border-border p-6 text-center">
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground/80">{hint}</p>}
    </div>
  );
}

function Pager({
  page,
  totalPages,
  isFetching,
  onPrevious,
  onNext,
}: {
  page: number;
  totalPages: number;
  isFetching: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
      <Button variant="outline" size="sm" disabled={page <= 1 || isFetching} onClick={onPrevious}>
        Previous
      </Button>
      <span className="text-xs text-muted-foreground">
        Page {page} / {totalPages}
      </span>
      <Button variant="outline" size="sm" disabled={page >= totalPages || isFetching} onClick={onNext}>
        Next
      </Button>
    </div>
  );
}
