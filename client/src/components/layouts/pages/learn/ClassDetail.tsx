// src/components/layouts/pages/learn/ClassDetail.tsx
//
// /learn/classes/[classId]: one class. Header with "Open class chat", owner controls
// (edit, join link, delete) or participant "Leave class", and two tabs: Materials
// (the class shelf: upload, new note, add from personal library, search) and Members
// (invite by username, join link bar, pending requests/invites, member roster).
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNowStrict } from "date-fns";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  Loader2,
  MoreVertical,
  Search,
  X,
} from "lucide-react";

import { getErrorMessage, isApiError } from "@/lib/api/client";
import { useDebounce } from "@/hooks/useDebounce";
import { useUnread } from "@/lib/features/chat/chatQueries";
import { isMuted } from "@/lib/features/chat/chatUnread";
import { UnreadCount, UnreadDot } from "@/components/layouts/pages/chat/ChatUnreadBadge";
import { useAiSettings, useUpdateAiSettings } from "@/lib/features/learn/learnAiQueries";
import {
  useApproveClassRequest,
  useBanClassMember,
  useCancelClassInvite,
  useClassDetail,
  useClassDocuments,
  useClassHistory,
  useDeclineClassRequest,
  useDeleteClass,
  useDeleteClassDocument,
  useInviteToClass,
  useLeaveClass,
  useRemoveClassMember,
  useReorderClassDocument,
  useUnbanClassMember,
  useUpdateClassDocument,
} from "@/lib/features/learn/learnClassesQueries";
import {
  formatBytes,
  LEARN_CLASS_BAN_REASON_MAX_LENGTH,
  LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH,
  LEARN_KIND_LABELS,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnClassHistoryItem,
  type LearnClassMember,
  type LearnSearchHit,
} from "@/lib/features/learn/learnTypes";
import { classInviteSchema } from "@/lib/features/learn/learnSchema";
import FieldCounter from "@/components/shared/FieldCounter";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FlourishOrnate } from "@/components/shared/flourishes";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "./LearnDialogs";
import {
  ClassFormDialog,
  ClassJoinLinkDialog,
  ClassNewNoteDialog,
  ClassRenameDocumentDialog,
  ClassUploadDialog,
  CopyFromLibraryDialog,
} from "./ClassDialogs";
import ClassHomeworkTab from "./ClassHomeworkTab";
import { VoiceNoteDialog } from "./LearnAudioControls";
import { LearnInlineError } from "./LearnInlineError";
import {
  BookshelfCase,
  CustomizeBookDialog,
  ViewModeToggle,
  type BookshelfDragState,
  type LearnViewMode,
} from "./bookshelf";

type ClassTab = "materials" | "homework" | "members";
type MembersSubTab = "members" | "pending" | "banned" | "history";

const describeHistoryItem = (item: LearnClassHistoryItem): string => {
  const actor = item.actor ? `@${item.actor.username}` : "A member";
  const target = item.target ? `@${item.target.username}` : "a member";
  switch (item.action) {
    case "class_created":
      return `${actor} created this class`;
    case "class_updated":
      return `${actor} updated class details`;
    case "join_link_enabled":
      return `${actor} turned on the join link`;
    case "join_link_disabled":
      return `${actor} turned off the join link`;
    case "join_link_replaced":
      return `${actor} replaced the join link`;
    case "join_link_approval_changed":
      return `${actor} updated join link approval`;
    case "member_joined_link":
      return `${target} joined via the join link`;
    case "member_joined_invite":
      return `${target} accepted an invite and joined`;
    case "member_left":
      return `${target} left the class`;
    case "invite_sent":
      return `${actor} invited ${target}`;
    case "invite_cancelled":
      return `${actor} cancelled the invite for ${target}`;
    case "invite_declined":
      return `${target} declined the class invite`;
    case "join_request_submitted":
      return `${target} requested to join via link`;
    case "join_request_approved":
      return `${actor} approved ${target}'s join request`;
    case "join_request_declined":
      return `${actor} declined ${target}'s join request`;
    case "member_kicked":
      return `${actor} kicked ${target}`;
    case "member_banned":
      return `${actor} banned ${target}`;
    case "member_unbanned":
      return `${actor} unbanned ${target}`;
  }
};

function ClassDocumentCard({
  document,
  isOwner,
  onCustomize,
  onRename,
  onDelete,
}: {
  document: LearnSearchHit;
  isOwner: boolean;
  onCustomize: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const href = `/learn/doc/${document.id}${document.match ? `?page=${document.match.pageNumber}` : ""}`;
  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-4 transition-colors hover:border-primary/60">
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Link href={href} className="line-clamp-2 break-words font-semibold hover:text-primary hover:underline">
            <span className="absolute inset-0" aria-hidden />
            {document.title}
          </Link>
          <p className="text-xs text-muted-foreground">
            {LEARN_KIND_LABELS[document.kind]}
            {document.pageCount > 0 && ` · ${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}`}
            {document.sizeBytes > 0 && ` · ${formatBytes(document.sizeBytes)}`}
          </p>
        </div>
        {isOwner && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative z-10 h-8 w-8 shrink-0"
                aria-label={`Options for ${document.title}`}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onCustomize}>Customize cover</DropdownMenuItem>
              <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {document.match && (
        <p
          className="line-clamp-3 border-l-2 border-primary/40 pl-2 text-xs text-muted-foreground [&_mark]:bg-primary/25 [&_mark]:text-foreground"
          // Sanitized by the API: only <mark> tags remain.
          dangerouslySetInnerHTML={{ __html: `Page ${document.match.pageNumber}: …${document.match.snippet}…` }}
        />
      )}

      <div className="mt-auto text-xs text-muted-foreground">
        Updated {formatDistanceToNowStrict(new Date(document.updatedAt), { addSuffix: true })}
      </div>
    </Card>
  );
}

export default function ClassDetail({ classId }: { classId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: ClassTab =
    tabParam === "members" ? "members" : tabParam === "homework" ? "homework" : "materials";
  const membersTabParam = searchParams.get("membersTab");
  const membersSubTab: MembersSubTab =
    membersTabParam === "pending" || membersTabParam === "banned" || membersTabParam === "history"
      ? membersTabParam
      : "members";

  const setTab = (next: ClassTab) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    if (next !== "members") params.delete("membersTab");
    if (next !== "homework") params.delete("hwTab");
    router.replace(`/learn/classes/${classId}?${params.toString()}`, { scroll: false });
  };

  const setMembersSubTab = (next: MembersSubTab) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "members");
    params.set("membersTab", next);
    router.replace(`/learn/classes/${classId}?${params.toString()}`, { scroll: false });
  };
  const [searchTerm, setSearchTerm] = useState("");
  const q = useDebounce(searchTerm, 350).trim();
  const [inviteUsername, setInviteUsername] = useState("");
  const [copiedQuickLink, setCopiedQuickLink] = useState(false);

  // Dialog states
  const [editOpen, setEditOpen] = useState(false);
  const [joinLinkOpen, setJoinLinkOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [voiceNoteOpen, setVoiceNoteOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [deleteClassOpen, setDeleteClassOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [renameDocTarget, setRenameDocTarget] = useState<LearnSearchHit | null>(null);
  const [customizeDocTarget, setCustomizeDocTarget] = useState<LearnSearchHit | null>(null);
  const [deleteDocTarget, setDeleteDocTarget] = useState<LearnSearchHit | null>(null);
  const [removeMemberTarget, setRemoveMemberTarget] = useState<LearnClassMember | null>(null);
  const [banMemberTarget, setBanMemberTarget] = useState<LearnClassMember | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banError, setBanError] = useState<string | null>(null);
  const [unbanningUserId, setUnbanningUserId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [createdBannerDismissed, setCreatedBannerDismissed] = useState(false);
  const showCreatedBanner = searchParams.get("created") === "1" && !createdBannerDismissed;
  const { data: aiSettingsData } = useAiSettings();
  const updateAiSettings = useUpdateAiSettings();
  const [optimisticViewMode, setOptimisticViewMode] = useState<LearnViewMode | null>(null);
  const viewMode: LearnViewMode =
    optimisticViewMode ?? aiSettingsData?.data.settings.libraryViewMode ?? "grid";
  const [dragState, setDragState] = useState<BookshelfDragState>({ draggingDocId: null, sourceShelfId: null });

  const changeViewMode = (next: LearnViewMode) => {
    if (next === viewMode) return;
    setPageError(null);
    setOptimisticViewMode(next);
    updateAiSettings.mutate(
      { libraryViewMode: next },
      {
        onSettled: () => setOptimisticViewMode(null),
        onError: (err) => setPageError(getErrorMessage(err, "We couldn't save your view preference.")),
      },
    );
  };

  const { data: classData, isLoading: classLoading, isError, error, refetch: refetchClass } = useClassDetail(classId);
  const learnClass = classData?.data.class;
  const { data: docsData, isLoading: docsLoading, isFetching: docsFetching } = useClassDocuments(classId, q);
  const documents = docsData?.data.documents ?? [];
  const historyEnabled = Boolean(
    learnClass && learnClass.role === "owner" && tab === "members" && membersSubTab === "history",
  );
  const {
    data: historyData,
    isLoading: historyLoading,
    isError: historyError,
    hasNextPage: historyHasMore,
    isFetchingNextPage: historyFetchingMore,
    fetchNextPage: fetchMoreHistory,
    refetch: refetchHistory,
  } = useClassHistory(classId, historyEnabled);
  const historyItems = historyData?.pages.flatMap((p) => p.data.items) ?? [];

  const { data: unread } = useUnread(Boolean(learnClass));
  const unreadRow = learnClass ? unread?.data?.find((r) => r.roomId === learnClass.chatRoomId) : undefined;
  const muted = isMuted(unreadRow?.mutedUntil);
  const mentions = unreadRow && !muted ? unreadRow.mentionCount : 0;
  const hasNew = !!unreadRow && unreadRow.unreadCount > 0;

  const deleteClass = useDeleteClass();
  const leaveClass = useLeaveClass();
  const inviteMember = useInviteToClass();
  const cancelInvite = useCancelClassInvite();
  const approveRequest = useApproveClassRequest();
  const declineRequest = useDeclineClassRequest();
  const removeMember = useRemoveClassMember();
  const banMember = useBanClassMember();
  const unbanMember = useUnbanClassMember();
  const deleteDoc = useDeleteClassDocument();
  const updateClassDoc = useUpdateClassDocument();
  const reorderClassDoc = useReorderClassDocument();

  const saveClassCover = async (values: { coverStyle: LearnBookCoverStyle; coverColor: LearnBookCoverColor }) => {
    if (!customizeDocTarget) return;
    setPageError(null);
    try {
      await updateClassDoc.mutateAsync({ classId, documentId: customizeDocTarget.id, ...values });
      toast.success("Book cover saved.");
      setCustomizeDocTarget(null);
    } catch (err) {
      setCustomizeDocTarget(null);
      setPageError(getErrorMessage(err, "We couldn't update the cover."));
    }
  };

  const handleClassDropAtSlot = async (docId: string, _targetShelfId: string, targetSlot: number) => {
    setDragState({ draggingDocId: null, sourceShelfId: null });
    setPageError(null);
    try {
      await reorderClassDoc.mutateAsync({ classId, documentId: docId, shelfOrder: targetSlot });
    } catch (err) {
      setPageError(getErrorMessage(err, "We couldn't move that book."));
    }
  };

  if (classLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isError || !learnClass) {
    const isUnavailable = !error || (isApiError(error) && error.status === 404);
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="flex w-full max-w-md flex-col items-start gap-3 border bg-card p-6 text-left">
          <h1 className="text-xl font-bold">
            {isUnavailable ? "This class is no longer available" : "We couldn\u2019t open this class"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isUnavailable
              ? "It may have been deleted by its owner, or you may no longer be a member."
              : getErrorMessage(error, "Please try again in a moment.")}
          </p>
          <Button asChild variant="outline" className="font-bold">
            <Link href="/learn/classes">Back to classes</Link>
          </Button>
        </div>
      </div>
    );
  }

  const isOwner = learnClass.role === "owner";
  const pendingTotal = learnClass.pendingRequests.length;

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    const parsed = classInviteSchema.safeParse({ username: inviteUsername });
    if (!parsed.success) {
      setInviteError(parsed.error.issues[0]?.message ?? "Enter a valid username.");
      return;
    }
    try {
      const res = await inviteMember.mutateAsync({ classId, username: parsed.data.username });
      setInviteUsername("");
      if (res.data.status === "joined") {
        toast.success(`${res.data.member.user.displayName} joined the class.`);
      } else {
        toast.success(`Invite sent to @${res.data.invite.user.username}.`);
      }
    } catch (err) {
      setInviteError(getErrorMessage(err, "We couldn't send that invite."));
    }
  };

  const handleQuickCopyLink = async () => {
    if (!learnClass.joinToken || typeof window === "undefined") return;
    setPageError(null);
    const url = `${window.location.origin}/learn/classes/join/${learnClass.joinToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedQuickLink(true);
      toast.success("Join link copied.");
      window.setTimeout(() => setCopiedQuickLink(false), 2000);
    } catch {
      setPageError("Couldn't copy the link. Open Manage link to select and copy it.");
    }
  };

  const handleDeleteClass = async () => {
    setPageError(null);
    try {
      await deleteClass.mutateAsync(classId);
      toast.success("Class deleted.");
      router.replace("/learn/classes");
    } catch (err) {
      setDeleteClassOpen(false);
      setPageError(getErrorMessage(err, "We couldn't delete the class."));
    }
  };

  const handleLeaveClass = async () => {
    setPageError(null);
    try {
      await leaveClass.mutateAsync(classId);
      toast.success(`You left ${learnClass.name}.`);
      router.replace("/learn/classes");
    } catch (err) {
      setLeaveOpen(false);
      setPageError(getErrorMessage(err, "We couldn't leave the class."));
    }
  };

  const handleDeleteDoc = async () => {
    if (!deleteDocTarget) return;
    setPageError(null);
    try {
      await deleteDoc.mutateAsync({ classId, documentId: deleteDocTarget.id });
      toast.success("Deleted.");
      setDeleteDocTarget(null);
    } catch (err) {
      setDeleteDocTarget(null);
      setPageError(getErrorMessage(err, "We couldn't delete that document."));
    }
  };

  const handleRemoveMember = async () => {
    if (!removeMemberTarget) return;
    setPageError(null);
    try {
      await removeMember.mutateAsync({ classId, userId: removeMemberTarget.userId });
      toast.success(`Kicked @${removeMemberTarget.user.username}.`);
      setRemoveMemberTarget(null);
    } catch (err) {
      setRemoveMemberTarget(null);
      setPageError(getErrorMessage(err, "We couldn't remove that member."));
    }
  };

  const handleBanMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banMemberTarget) return;
    setBanError(null);
    try {
      await banMember.mutateAsync({
        classId,
        userId: banMemberTarget.userId,
        reason: banReason.trim(),
      });
      toast.success(`Banned @${banMemberTarget.user.username} from this class.`);
      setBanMemberTarget(null);
      setBanReason("");
    } catch (err) {
      setBanError(getErrorMessage(err, "We couldn't ban that member."));
    }
  };

  const handleUnbanMember = async (userId: string, username: string) => {
    setPageError(null);
    setUnbanningUserId(userId);
    try {
      await unbanMember.mutateAsync({ classId, userId });
      toast.success(`Unbanned @${username}.`);
    } catch (err) {
      setPageError(getErrorMessage(err, "We couldn't unban that member."));
    } finally {
      setUnbanningUserId(null);
    }
  };

  const joinLinkUrl =
    learnClass.joinToken && typeof window !== "undefined"
      ? `${window.location.origin}/learn/classes/join/${learnClass.joinToken}`
      : "";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        {/* Header */}
        <header className="space-y-4">
          <Link
            href="/learn/classes"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All classes
          </Link>

          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={
                    isOwner
                      ? "bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary"
                      : "bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground"
                  }
                >
                  {isOwner ? "Owner" : "Member"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {learnClass.memberCount} {learnClass.memberCount === 1 ? "member" : "members"} ·{" "}
                  {learnClass.documentCount} {learnClass.documentCount === 1 ? "document" : "documents"}
                </span>
              </div>
              <h1 className="break-words text-3xl font-bold leading-tight md:text-4xl">{learnClass.name}</h1>
              {learnClass.description && (
                <p className="max-w-2xl text-sm text-muted-foreground md:text-base">{learnClass.description}</p>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button asChild className="font-bold">
                <Link href={`/chat/pub/${learnClass.chatRoomId}`}>
                  Open class chat
                  {mentions > 0 ? (
                    <span className="ml-2">
                      <UnreadCount count={mentions} label={`${mentions} for you`} />
                    </span>
                  ) : (
                    hasNew && (
                      <span className="ml-2">
                        <UnreadDot />
                      </span>
                    )
                  )}
                </Link>
              </Button>

              {isOwner ? (
                <>
                  <Button variant="outline" onClick={() => setJoinLinkOpen(true)} className="font-bold">
                    Join link
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="icon" aria-label="Class options">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setEditOpen(true)}>Edit class</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => setDeleteClassOpen(true)}
                        className="text-destructive focus:text-destructive"
                      >
                        Delete class
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : (
                <Button variant="outline" onClick={() => setLeaveOpen(true)} className="font-bold text-destructive hover:text-destructive">
                  Leave class
                </Button>
              )}
            </div>
          </div>
        </header>

        <LearnInlineError message={pageError} onDismiss={() => setPageError(null)} />

        {/* Immediate post-create join link card */}
        {showCreatedBanner && isOwner && learnClass.joinToken && (
          <Card className="space-y-3 border border-primary/40 bg-primary/5 p-4" data-testid="class-created-join-link">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-bold">Class created. Share your join link:</p>
                <p className="text-xs text-muted-foreground">
                  {learnClass.joinLinkRequiresApproval
                    ? "Anyone with this link can request to join. You'll approve requests under Members."
                    : "Anyone with this link can join right away. You can turn it off or require approval anytime."}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                onClick={() => setCreatedBannerDismissed(true)}
                aria-label="Dismiss banner"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={joinLinkUrl}
                readOnly
                aria-label="Class join link"
                className="bg-background font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="flex shrink-0 items-center gap-2">
                <Button type="button" onClick={() => void handleQuickCopyLink()} className="font-bold">
                  {copiedQuickLink ? "Copied" : "Copy link"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setJoinLinkOpen(true)} className="font-bold">
                  Manage link
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b" role="tablist" aria-label="Class sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "materials"}
            onClick={() => setTab("materials")}
            className={cn(
              "inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-colors",
              tab === "materials"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            Materials ({learnClass.documentCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "homework"}
            onClick={() => setTab("homework")}
            className={cn(
              "inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-colors",
              tab === "homework"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            Homework
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "members"}
            onClick={() => setTab("members")}
            className={cn(
              "inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-colors",
              tab === "members"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            Members ({learnClass.members.length})
            {isOwner && pendingTotal > 0 && (
              <span className="bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">
                {pendingTotal}
              </span>
            )}
          </button>
        </div>

        {/* MATERIALS TAB */}
        {tab === "materials" && (
          <section className="space-y-5" aria-label="Class materials">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search class materials..."
                  aria-label="Search class materials"
                  className="pl-9 pr-8"
                />
                {searchTerm && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
                    onClick={() => setSearchTerm("")}
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ViewModeToggle value={viewMode} onChange={changeViewMode} />
                {isOwner && (
                  <>
                    <Button size="sm" onClick={() => setUploadOpen(true)} className="font-bold">
                      Add files
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setNoteOpen(true)} className="font-bold">
                      New note
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setVoiceNoteOpen(true)} className="font-bold">
                      Voice note
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)} className="font-bold">
                      Add from my library
                    </Button>
                  </>
                )}
              </div>
            </div>

            {docsFetching && !docsLoading && (
              <p className="text-xs font-medium text-muted-foreground">Searching...</p>
            )}

            {docsLoading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="space-y-3 border bg-card p-4">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                ))}
              </div>
            ) : viewMode === "bookshelf" ? (
              <BookshelfCase
                shelfId={learnClass.shelfId}
                title={`${learnClass.name} shelf`}
                description={learnClass.description}
                woodTone={learnClass.shelfWoodTone}
                decoration={learnClass.shelfDecoration}
                documents={documents}
                hrefForDocument={(doc) =>
                  `/learn/doc/${doc.id}${doc.match ? `?page=${doc.match.pageNumber}` : ""}`
                }
                canEdit={isOwner}
                canReorder={isOwner && !q}
                isSearching={Boolean(q)}
                dragState={dragState}
                onDragStartDoc={(docId, fromShelfId) =>
                  setDragState({ draggingDocId: docId, sourceShelfId: fromShelfId })
                }
                onDragEndDoc={() => setDragState({ draggingDocId: null, sourceShelfId: null })}
                onDropAtSlot={(docId, targetShelfId, slot) =>
                  void handleClassDropAtSlot(docId, targetShelfId, slot)
                }
                onEditShelf={isOwner ? () => setEditOpen(true) : undefined}
                onAddFile={isOwner ? () => setUploadOpen(true) : undefined}
                bookActions={
                  isOwner
                    ? {
                        onCustomize: (doc) => setCustomizeDocTarget(doc),
                        onRename: (doc) => setRenameDocTarget(doc),
                        onDelete: (doc) => setDeleteDocTarget(doc),
                      }
                    : undefined
                }
              />
            ) : documents.length === 0 ? (
              <div className="flex flex-col items-start gap-3 border border-dashed bg-muted/15 p-8 text-left">
                <div className="space-y-1">
                  <p className="font-semibold">
                    {q ? `No materials match "${q}"` : "No materials yet"}
                  </p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    {q
                      ? "Try different words or clear the search."
                      : isOwner
                        ? "Upload files, write a note, or copy documents from your personal library."
                        : "The class owner hasn't added materials yet."}
                  </p>
                </div>
                {isOwner && !q && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => setUploadOpen(true)} className="font-bold">
                      Add files
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)} className="font-bold">
                      Add from my library
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {documents.map((doc) => (
                  <ClassDocumentCard
                    key={doc.id}
                    document={doc}
                    isOwner={isOwner}
                    onCustomize={() => setCustomizeDocTarget(doc)}
                    onRename={() => setRenameDocTarget(doc)}
                    onDelete={() => setDeleteDocTarget(doc)}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* HOMEWORK TAB */}
        {tab === "homework" && <ClassHomeworkTab classId={classId} isOwner={isOwner} />}

        {/* MEMBERS TAB */}
        {tab === "members" && (
          <section className="space-y-5" aria-label="Class members">
            {isOwner && (
              <div
                className="flex max-w-full items-center gap-1 overflow-x-auto border-b pb-1"
                role="tablist"
                aria-label="Member management sections"
              >
                {(
                  [
                    { id: "members", label: "Members", count: learnClass.members.length, urgent: false },
                    {
                      id: "pending",
                      label: "Pending",
                      count: learnClass.pendingRequests.length + learnClass.pendingInvites.length,
                      urgent: learnClass.pendingRequests.length > 0,
                    },
                    { id: "banned", label: "Banned", count: learnClass.bannedMembers.length, urgent: false },
                    { id: "history", label: "History", count: null, urgent: false },
                  ] as const
                ).map((sub) => {
                  const active = membersSubTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setMembersSubTab(sub.id);
                        void refetchClass();
                        if (sub.id === "history") void refetchHistory();
                      }}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors",
                        active
                          ? "border-primary text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span>{sub.label}</span>
                      {sub.count !== null && (
                        <span
                          className={cn(
                            "px-1.5 py-px text-[10px] font-bold tabular-nums",
                            sub.urgent
                              ? "bg-primary text-primary-foreground"
                              : active
                                ? "bg-primary/15 text-primary"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {sub.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sub-tab 1: Members (everyone sees roster; owner also sees Invite & Join link cards) */}
            {(!isOwner || membersSubTab === "members") && (
              <div className="space-y-6">
                {isOwner && (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {/* Invite by username */}
                    <Card className="space-y-3 border bg-card p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <h2 className="text-sm font-bold">Invite a member</h2>
                          <p className="text-xs text-muted-foreground">
                            Send an in-app invite by username. They&apos;ll get a bell notification.
                          </p>
                        </div>
                        <FieldCounter
                          count={inviteUsername.length}
                          max={LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH}
                          className="shrink-0"
                        />
                      </div>
                      <form onSubmit={(e) => void handleInviteSubmit(e)} className="flex gap-2">
                        <Input
                          value={inviteUsername}
                          onChange={(e) => setInviteUsername(e.target.value)}
                          placeholder="username"
                          maxLength={LEARN_CLASS_INVITE_USERNAME_MAX_LENGTH}
                          aria-label="Username to invite"
                          disabled={inviteMember.isPending}
                        />
                        <Button type="submit" disabled={inviteMember.isPending || !inviteUsername.trim()} className="shrink-0 font-bold">
                          {inviteMember.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                          Invite
                        </Button>
                      </form>
                      <LearnInlineError message={inviteError} onDismiss={() => setInviteError(null)} />
                    </Card>

                    {/* Quick join link status */}
                    <Card className="flex flex-col justify-between gap-3 border bg-card p-4">
                      <div className="space-y-0.5">
                        <h2 className="text-sm font-bold">Join link</h2>
                        <p className="text-xs text-muted-foreground">
                          {learnClass.joinToken === null
                            ? "Link is currently turned off."
                            : learnClass.joinLinkRequiresApproval
                              ? "Link is on · You approve each request."
                              : "Link is on · Anyone with the link joins immediately."}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {learnClass.joinToken && (
                          <Button size="sm" variant="outline" onClick={() => void handleQuickCopyLink()} className="font-bold">
                            {copiedQuickLink ? "Copied" : "Copy link"}
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => setJoinLinkOpen(true)} className="font-bold">
                          Manage link
                        </Button>
                      </div>
                    </Card>
                  </div>
                )}

                {/* Members roster */}
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-muted-foreground">
                    Members ({learnClass.members.length})
                  </h3>
                  <div className="divide-y border bg-card">
                    {learnClass.members.map((member) => (
                      <div key={member.userId} className="flex items-center justify-between gap-3 p-3.5">
                        <Link href={`/profile/${member.user.username}`} className="flex min-w-0 flex-1 items-center gap-3">
                          <Avatar className="h-9 w-9 border">
                            <AvatarImage src={member.user.profileImage || undefined} />
                            <AvatarFallback className="bg-muted text-xs font-bold">
                              {member.user.username.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold hover:underline">{member.user.displayName}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              @{member.user.username} · Joined{" "}
                              {formatDistanceToNowStrict(new Date(member.joinedAt), { addSuffix: true })}
                            </p>
                          </div>
                        </Link>
                        <div className="flex shrink-0 items-center gap-2">
                          <span
                            className={
                              member.role === "owner"
                                ? "bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary"
                                : "bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground"
                            }
                          >
                            {member.role === "owner" ? "Owner" : "Member"}
                          </span>
                          {isOwner && member.role !== "owner" && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setRemoveMemberTarget(member)}
                                className="h-8 px-2.5 text-xs font-bold text-muted-foreground hover:text-foreground"
                                aria-label={`Remove ${member.user.username}`}
                              >
                                Kick
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setBanMemberTarget(member);
                                  setBanReason("");
                                  setBanError(null);
                                }}
                                className="h-8 px-2.5 text-xs font-bold text-destructive hover:text-destructive"
                                aria-label={`Ban ${member.user.username}`}
                              >
                                Ban
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Sub-tab 2: Pending (owner only — join requests + outgoing invites) */}
            {isOwner && membersSubTab === "pending" && (
              <div className="space-y-6">
                {learnClass.pendingRequests.length === 0 && learnClass.pendingInvites.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                    <h3 className="text-base font-bold">Nothing pending</h3>
                    <p className="text-sm text-muted-foreground">
                      Join link requests waiting for approval and invites you&apos;ve sent appear here.
                    </p>
                  </div>
                ) : (
                  <>
                    {learnClass.pendingRequests.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-sm font-bold text-muted-foreground">
                          Join requests ({learnClass.pendingRequests.length})
                        </h3>
                        <div className="space-y-2">
                          {learnClass.pendingRequests.map((reqItem) => (
                            <Card key={reqItem.id} className="flex flex-row flex-wrap items-center justify-between gap-3 border border-primary/30 bg-primary/5 p-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <Avatar className="h-9 w-9 border">
                                  <AvatarImage src={reqItem.user.profileImage || undefined} />
                                  <AvatarFallback className="bg-muted text-xs font-bold">
                                    {reqItem.user.username.slice(0, 2).toUpperCase()}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold">{reqItem.user.displayName}</p>
                                  <p className="truncate text-xs text-muted-foreground">@{reqItem.user.username}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={declineRequest.isPending || approveRequest.isPending}
                                  onClick={async () => {
                                    setPageError(null);
                                    try {
                                      await declineRequest.mutateAsync({ classId, requestId: reqItem.id });
                                      toast.success("Request declined.");
                                    } catch (err) {
                                      setPageError(getErrorMessage(err, "We couldn't decline that request."));
                                    }
                                  }}
                                  className="font-bold"
                                >
                                  Decline
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={approveRequest.isPending || declineRequest.isPending}
                                  onClick={async () => {
                                    setPageError(null);
                                    try {
                                      await approveRequest.mutateAsync({ classId, requestId: reqItem.id });
                                      toast.success(`${reqItem.user.displayName} joined the class.`);
                                    } catch (err) {
                                      setPageError(getErrorMessage(err, "We couldn't approve that request."));
                                    }
                                  }}
                                  className="font-bold"
                                >
                                  Approve
                                </Button>
                              </div>
                            </Card>
                          ))}
                        </div>
                      </div>
                    )}

                    {learnClass.pendingInvites.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-sm font-bold text-muted-foreground">
                          Sent invites ({learnClass.pendingInvites.length})
                        </h3>
                        <div className="space-y-2">
                          {learnClass.pendingInvites.map((inv) => (
                            <Card key={inv.id} className="flex flex-row items-center justify-between gap-3 border bg-card p-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <Avatar className="h-9 w-9 border">
                                  <AvatarImage src={inv.user.profileImage || undefined} />
                                  <AvatarFallback className="bg-muted text-xs font-bold">
                                    {inv.user.username.slice(0, 2).toUpperCase()}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold">{inv.user.displayName}</p>
                                  <p className="truncate text-xs text-muted-foreground">@{inv.user.username}</p>
                                </div>
                              </div>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={cancelInvite.isPending}
                                onClick={async () => {
                                  setPageError(null);
                                  try {
                                    await cancelInvite.mutateAsync({ classId, inviteId: inv.id });
                                    toast.success("Invite cancelled.");
                                  } catch (err) {
                                    setPageError(getErrorMessage(err, "We couldn't cancel that invite."));
                                  }
                                }}
                                className="text-xs font-bold text-muted-foreground hover:text-destructive"
                              >
                                Cancel
                              </Button>
                            </Card>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Sub-tab 3: Banned (owner only) */}
            {isOwner && membersSubTab === "banned" && (
              <div className="space-y-2" data-testid="class-banned-members">
                {learnClass.bannedMembers.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                    <h3 className="text-base font-bold">No banned members</h3>
                    <p className="text-sm text-muted-foreground">
                      Anyone you ban from this class appears here and can be unbanned at any time.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y border bg-card">
                    {learnClass.bannedMembers.map((ban) => {
                      const busy = unbanningUserId === ban.userId;
                      return (
                        <div key={ban.userId} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <Avatar className="h-9 w-9 border">
                              <AvatarImage src={ban.user.profileImage || undefined} />
                              <AvatarFallback className="bg-muted text-xs font-bold">
                                {ban.user.username.slice(0, 2).toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">{ban.user.displayName}</p>
                              <p className="truncate text-xs text-muted-foreground">
                                @{ban.user.username} · Banned{" "}
                                {formatDistanceToNowStrict(new Date(ban.createdAt), { addSuffix: true })}
                              </p>
                              {ban.reason && (
                                <p className="mt-0.5 break-words text-xs text-muted-foreground">
                                  Reason: {ban.reason}
                                </p>
                              )}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleUnbanMember(ban.userId, ban.user.username)}
                            className="h-8 shrink-0 text-xs font-bold"
                          >
                            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                            Unban
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 4: History (owner only, kept for 90 days) */}
            {isOwner && membersSubTab === "history" && (
              <div className="space-y-3" data-testid="class-member-history">
                <p className="text-xs text-muted-foreground">
                  Membership, invite, kick, ban, and join-link activity. Entries are kept for 90 days.
                </p>
                {historyLoading ? (
                  <div className="space-y-2">
                    {[1, 2, 3].map((i) => (
                      <Skeleton key={i} className="h-14 w-full" />
                    ))}
                  </div>
                ) : historyError ? (
                  <div className="flex flex-col items-start gap-2 border border-dashed p-6 text-left">
                    <p className="text-sm font-semibold">We couldn&apos;t load class history.</p>
                    <Button size="sm" variant="outline" onClick={() => void refetchHistory()}>
                      Try again
                    </Button>
                  </div>
                ) : historyItems.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 border border-dashed bg-muted/15 p-8 text-left">
                    <h3 className="text-base font-bold">No activity recorded yet</h3>
                    <p className="text-sm text-muted-foreground">
                      Member joins, invites, kicks, bans, and join-link changes will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="divide-y border bg-card">
                      {historyItems.map((item) => {
                        const avatarUser = item.actor ?? item.target;
                        return (
                          <div key={item.id} className="flex items-start justify-between gap-3 p-3.5">
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <Avatar className="mt-0.5 h-8 w-8 shrink-0 border">
                                <AvatarImage src={avatarUser?.profileImage || undefined} />
                                <AvatarFallback className="bg-muted text-[11px] font-bold">
                                  {(avatarUser?.username ?? "?").slice(0, 2).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <p className="break-words text-sm font-medium">{describeHistoryItem(item)}</p>
                                {item.details && (
                                  <p className="mt-0.5 break-words text-xs text-muted-foreground">{item.details}</p>
                                )}
                              </div>
                            </div>
                            <span
                              className="shrink-0 text-xs text-muted-foreground tabular-nums"
                              title={new Date(item.createdAt).toLocaleString()}
                            >
                              {formatDistanceToNowStrict(new Date(item.createdAt), { addSuffix: true })}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {historyHasMore && (
                      <div className="flex justify-center">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={historyFetchingMore}
                          onClick={() => void fetchMoreHistory()}
                          className="font-bold"
                        >
                          {historyFetchingMore && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                          Load more
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Dialogs */}
      {isOwner && (
        <>
          {editOpen && <ClassFormDialog open onOpenChange={setEditOpen} learnClass={learnClass} />}
          <ClassJoinLinkDialog open={joinLinkOpen} onOpenChange={setJoinLinkOpen} learnClass={learnClass} />
          <ClassUploadDialog
            open={uploadOpen}
            onOpenChange={setUploadOpen}
            classId={classId}
            woodTone={learnClass.shelfWoodTone}
          />
          {noteOpen && (
            <ClassNewNoteDialog
              open
              onOpenChange={setNoteOpen}
              classId={classId}
              woodTone={learnClass.shelfWoodTone}
            />
          )}
          {copyOpen && <CopyFromLibraryDialog open onOpenChange={setCopyOpen} classId={classId} />}
          {renameDocTarget && (
            <ClassRenameDocumentDialog
              open
              onOpenChange={(open) => !open && setRenameDocTarget(null)}
              classId={classId}
              document={renameDocTarget}
            />
          )}
          {customizeDocTarget && (
            <CustomizeBookDialog
              key={customizeDocTarget.id}
              open
              onOpenChange={(open) => !open && setCustomizeDocTarget(null)}
              document={customizeDocTarget}
              woodTone={learnClass.shelfWoodTone}
              pending={updateClassDoc.isPending}
              onSave={saveClassCover}
            />
          )}
          {voiceNoteOpen && (
            <VoiceNoteDialog
              open
              onOpenChange={setVoiceNoteOpen}
              classId={classId}
              onCreated={(docId) => router.push(`/learn/doc/${docId}`)}
            />
          )}
          <ConfirmDeleteDialog
            open={deleteDocTarget !== null}
            onOpenChange={(open) => !open && setDeleteDocTarget(null)}
            title="Delete this document?"
            description={
              deleteDocTarget
                ? `"${deleteDocTarget.title}" will be removed from this class. If you copied it from your library, your personal copy stays untouched.`
                : ""
            }
            confirmLabel="Delete"
            pending={deleteDoc.isPending}
            onConfirm={() => void handleDeleteDoc()}
          />
          <ConfirmDeleteDialog
            open={removeMemberTarget !== null}
            onOpenChange={(open) => !open && setRemoveMemberTarget(null)}
            title="Kick member?"
            description={
              removeMemberTarget
                ? `@${removeMemberTarget.user.username} will be kicked from ${learnClass.name} and its class chat. They can rejoin later if invited or given a join link.`
                : ""
            }
            confirmLabel="Remove"
            pending={removeMember.isPending}
            onConfirm={() => void handleRemoveMember()}
          />
          <Dialog
            open={banMemberTarget !== null}
            onOpenChange={(open) => {
              if (!open) {
                setBanMemberTarget(null);
                setBanReason("");
                setBanError(null);
              }
            }}
          >
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Ban @{banMemberTarget?.user.username}?</DialogTitle>
                <DialogDescription>
                  They will be removed from {learnClass.name} and its class chat, and blocked from rejoining by link or
                  invite until you unban them.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={(e) => void handleBanMember(e)} className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="ban-member-reason">Reason (optional)</Label>
                    <FieldCounter count={banReason.length} max={LEARN_CLASS_BAN_REASON_MAX_LENGTH} />
                  </div>
                  <Textarea
                    id="ban-member-reason"
                    rows={3}
                    value={banReason}
                    onChange={(e) => setBanReason(e.target.value)}
                    maxLength={LEARN_CLASS_BAN_REASON_MAX_LENGTH}
                    className="max-h-40 overflow-y-auto"
                    placeholder="Why are you banning this member?"
                  />
                </div>
                <LearnInlineError message={banError} onDismiss={() => setBanError(null)} />
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setBanMemberTarget(null);
                      setBanReason("");
                      setBanError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="destructive" disabled={banMember.isPending} className="font-bold">
                    {banMember.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Ban member
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
          <ConfirmDeleteDialog
            open={deleteClassOpen}
            onOpenChange={setDeleteClassOpen}
            title="Delete this class?"
            description={`"${learnClass.name}", its class shelf and its class chat will be deleted for good. This can't be undone.`}
            confirmLabel="Delete class"
            pending={deleteClass.isPending}
            onConfirm={() => void handleDeleteClass()}
          />
        </>
      )}

      {!isOwner && (
        <ConfirmDeleteDialog
          open={leaveOpen}
          onOpenChange={setLeaveOpen}
          title={`Leave ${learnClass.name}?`}
          description="You'll lose access to the class materials and its class chat. You'll need a new invite or join link to come back."
          confirmLabel="Leave class"
          pending={leaveClass.isPending}
          onConfirm={() => void handleLeaveClass()}
        />
      )}
    </div>
  );
}
