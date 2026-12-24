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
  BookOpen,
  Check,
  ClipboardList,
  Copy,
  FileText,
  GraduationCap,
  Library,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  Mic,
  MoreVertical,
  NotebookPen,
  Paintbrush,
  Pencil,
  Search,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useDebounce } from "@/hooks/useDebounce";
import { useUnread } from "@/lib/features/chat/chatQueries";
import { isMuted } from "@/lib/features/chat/chatUnread";
import { UnreadCount, UnreadDot } from "@/components/layouts/pages/chat/ChatUnreadBadge";
import {
  useApproveClassRequest,
  useCancelClassInvite,
  useClassDetail,
  useClassDocuments,
  useDeclineClassRequest,
  useDeleteClass,
  useDeleteClassDocument,
  useInviteToClass,
  useLeaveClass,
  useRemoveClassMember,
  useReorderClassDocument,
  useUpdateClassDocument,
} from "@/lib/features/learn/learnClassesQueries";
import {
  formatBytes,
  LEARN_KIND_LABELS,
  type LearnBookCoverColor,
  type LearnBookCoverStyle,
  type LearnClassMember,
  type LearnSearchHit,
} from "@/lib/features/learn/learnTypes";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FlourishOrnate } from "@/components/shared/flourishes";
import { cn } from "@/lib/utils";
import { KIND_ICONS } from "./LearnLibrary";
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
import {
  BookshelfCase,
  CustomizeBookDialog,
  ViewModeToggle,
  type BookshelfDragState,
  type LearnViewMode,
} from "./BookshelfView";

type ClassTab = "materials" | "homework" | "members";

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
  const Icon = KIND_ICONS[document.kind];
  const href = `/learn/doc/${document.id}${document.match ? `?page=${document.match.pageNumber}` : ""}`;
  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-4 transition-colors hover:border-primary/60">
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>

      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary/15 text-primary">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <Link href={href} className="line-clamp-2 break-words font-semibold hover:text-primary hover:underline">
            <span className="absolute inset-0" aria-hidden />
            {document.title}
          </Link>
          <p className="mt-1 text-xs text-muted-foreground">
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
              <DropdownMenuItem onClick={onCustomize}>
                <Paintbrush className="mr-2 h-4 w-4" /> Customize cover
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onRename}>
                <Pencil className="mr-2 h-4 w-4" /> Rename
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
                <Trash2 className="mr-2 h-4 w-4" /> Delete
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
  const initialTab: ClassTab =
    tabParam === "members" ? "members" : tabParam === "homework" ? "homework" : "materials";

  const [tab, setTab] = useState<ClassTab>(initialTab);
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
  const [viewMode, setViewMode] = useState<LearnViewMode>(() => {
    if (typeof window === "undefined") return "grid";
    return window.localStorage.getItem("ff_learn_class_view_mode") === "bookshelf" ? "bookshelf" : "grid";
  });
  const [dragState, setDragState] = useState<BookshelfDragState>({ draggingDocId: null, sourceShelfId: null });

  const changeViewMode = (next: LearnViewMode) => {
    setViewMode(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("ff_learn_class_view_mode", next);
    }
  };

  const { data: classData, isLoading: classLoading, isError, error } = useClassDetail(classId);
  const learnClass = classData?.data.class;
  const { data: docsData, isLoading: docsLoading, isFetching: docsFetching } = useClassDocuments(classId, q);
  const documents = docsData?.data.documents ?? [];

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
  const deleteDoc = useDeleteClassDocument();
  const updateClassDoc = useUpdateClassDocument();
  const reorderClassDoc = useReorderClassDocument();

  const saveClassCover = async (values: { coverStyle: LearnBookCoverStyle; coverColor: LearnBookCoverColor }) => {
    if (!customizeDocTarget) return;
    try {
      await updateClassDoc.mutateAsync({ classId, documentId: customizeDocTarget.id, ...values });
      toast.success("Book cover saved.");
      setCustomizeDocTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't update the cover."));
    }
  };

  const handleClassDropAtSlot = async (docId: string, _targetShelfId: string, targetSlot: number) => {
    setDragState({ draggingDocId: null, sourceShelfId: null });
    try {
      await reorderClassDoc.mutateAsync({ classId, documentId: docId, shelfOrder: targetSlot });
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't move that book."));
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
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center bg-muted text-muted-foreground">
          <GraduationCap className="h-6 w-6" />
        </span>
        <h1 className="text-xl font-bold">We couldn&apos;t open this class</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {getErrorMessage(error, "It may have been deleted, or you may no longer be a member.")}
        </p>
        <Button asChild variant="outline" className="font-bold">
          <Link href="/learn/classes">Back to classes</Link>
        </Button>
      </div>
    );
  }

  const isOwner = learnClass.role === "owner";
  const pendingTotal = learnClass.pendingRequests.length;

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inviteUsername.trim();
    if (!cleaned) return;
    try {
      const res = await inviteMember.mutateAsync({ classId, username: cleaned });
      setInviteUsername("");
      if (res.data.status === "joined") {
        toast.success(`${res.data.member.user.displayName} joined the class.`);
      } else {
        toast.success(`Invite sent to @${res.data.invite.user.username}.`);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't send that invite."));
    }
  };

  const handleQuickCopyLink = async () => {
    if (!learnClass.joinToken || typeof window === "undefined") return;
    const url = `${window.location.origin}/learn/classes/join/${learnClass.joinToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedQuickLink(true);
      toast.success("Join link copied.");
      window.setTimeout(() => setCopiedQuickLink(false), 2000);
    } catch {
      toast.error("Couldn't copy the link.");
    }
  };

  const handleDeleteClass = async () => {
    try {
      await deleteClass.mutateAsync(classId);
      toast.success("Class deleted.");
      router.replace("/learn/classes");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't delete the class."));
    }
  };

  const handleLeaveClass = async () => {
    try {
      await leaveClass.mutateAsync(classId);
      toast.success(`You left ${learnClass.name}.`);
      router.replace("/learn/classes");
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't leave the class."));
    }
  };

  const handleDeleteDoc = async () => {
    if (!deleteDocTarget) return;
    try {
      await deleteDoc.mutateAsync({ classId, documentId: deleteDocTarget.id });
      toast.success("Deleted.");
      setDeleteDocTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't delete that document."));
    }
  };

  const handleRemoveMember = async () => {
    if (!removeMemberTarget) return;
    try {
      await removeMember.mutateAsync({ classId, userId: removeMemberTarget.userId });
      toast.success(`Removed @${removeMemberTarget.user.username}.`);
      setRemoveMemberTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't remove that member."));
    }
  };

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
                  <MessageSquare className="mr-2 h-4 w-4" />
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
                    <Link2 className="mr-2 h-4 w-4" />
                    Join link
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="icon" aria-label="Class options">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setEditOpen(true)}>
                        <Pencil className="mr-2 h-4 w-4" /> Edit class
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => setDeleteClassOpen(true)}
                        className="text-destructive focus:text-destructive"
                      >
                        <Trash2 className="mr-2 h-4 w-4" /> Delete class
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : (
                <Button variant="outline" onClick={() => setLeaveOpen(true)} className="font-bold text-destructive hover:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" />
                  Leave class
                </Button>
              )}
            </div>
          </div>
        </header>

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
            <BookOpen className="h-4 w-4" />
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
            <ClipboardList className="h-4 w-4" />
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
            <Users className="h-4 w-4" />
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
                      <Upload className="mr-1.5 h-3.5 w-3.5" />
                      Add files
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setNoteOpen(true)} className="font-bold">
                      <NotebookPen className="mr-1.5 h-3.5 w-3.5" />
                      New note
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setVoiceNoteOpen(true)} className="font-bold">
                      <Mic className="mr-1.5 h-3.5 w-3.5 text-primary" />
                      Voice note
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)} className="font-bold">
                      <Library className="mr-1.5 h-3.5 w-3.5" />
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
              <div className="flex flex-col items-center justify-center gap-3 border border-dashed bg-muted/15 p-12 text-center">
                <FileText className="h-6 w-6 text-muted-foreground" />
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
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    <Button size="sm" onClick={() => setUploadOpen(true)} className="font-bold">
                      <Upload className="mr-1.5 h-3.5 w-3.5" />
                      Add files
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)} className="font-bold">
                      <Library className="mr-1.5 h-3.5 w-3.5" />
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
          <section className="space-y-6" aria-label="Class members">
            {isOwner && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Invite by username */}
                <Card className="space-y-3 border bg-card p-4">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-bold">Invite a member</h2>
                    <p className="text-xs text-muted-foreground">
                      Send an in-app invite by username. They&apos;ll get a bell notification.
                    </p>
                  </div>
                  <form onSubmit={(e) => void handleInviteSubmit(e)} className="flex gap-2">
                    <Input
                      value={inviteUsername}
                      onChange={(e) => setInviteUsername(e.target.value)}
                      placeholder="username"
                      aria-label="Username to invite"
                      disabled={inviteMember.isPending}
                    />
                    <Button type="submit" disabled={inviteMember.isPending || !inviteUsername.trim()} className="shrink-0 font-bold">
                      {inviteMember.isPending ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <UserPlus className="mr-1.5 h-4 w-4" />
                      )}
                      Invite
                    </Button>
                  </form>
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
                        {copiedQuickLink ? (
                          <Check className="mr-1.5 h-3.5 w-3.5 text-primary" />
                        ) : (
                          <Copy className="mr-1.5 h-3.5 w-3.5" />
                        )}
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

            {/* Pending join requests (owner only) */}
            {isOwner && learnClass.pendingRequests.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Join requests ({learnClass.pendingRequests.length})
                </h3>
                <div className="space-y-2">
                  {learnClass.pendingRequests.map((reqItem) => (
                    <Card key={reqItem.id} className="flex flex-wrap items-center justify-between gap-3 border border-primary/30 bg-primary/5 p-3">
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
                            try {
                              await declineRequest.mutateAsync({ classId, requestId: reqItem.id });
                              toast.success("Request declined.");
                            } catch (err) {
                              toast.error(getErrorMessage(err, "We couldn't decline that request."));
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
                            try {
                              await approveRequest.mutateAsync({ classId, requestId: reqItem.id });
                              toast.success(`${reqItem.user.displayName} joined the class.`);
                            } catch (err) {
                              toast.error(getErrorMessage(err, "We couldn't approve that request."));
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

            {/* Pending outgoing invites (owner only) */}
            {isOwner && learnClass.pendingInvites.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Pending invites ({learnClass.pendingInvites.length})
                </h3>
                <div className="space-y-2">
                  {learnClass.pendingInvites.map((inv) => (
                    <Card key={inv.id} className="flex items-center justify-between gap-3 border bg-card p-3">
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
                          try {
                            await cancelInvite.mutateAsync({ classId, inviteId: inv.id });
                            toast.success("Invite cancelled.");
                          } catch (err) {
                            toast.error(getErrorMessage(err, "We couldn't cancel that invite."));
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

            {/* Members roster */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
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
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRemoveMemberTarget(member)}
                          className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${member.user.username}`}
                        >
                          <UserMinus className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Dialogs */}
      {isOwner && (
        <>
          {editOpen && <ClassFormDialog open onOpenChange={setEditOpen} learnClass={learnClass} />}
          <ClassJoinLinkDialog open={joinLinkOpen} onOpenChange={setJoinLinkOpen} learnClass={learnClass} />
          <ClassUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} classId={classId} />
          <ClassNewNoteDialog open={noteOpen} onOpenChange={setNoteOpen} classId={classId} />
          <CopyFromLibraryDialog open={copyOpen} onOpenChange={setCopyOpen} classId={classId} />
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
            title="Remove member?"
            description={
              removeMemberTarget
                ? `@${removeMemberTarget.user.username} will be removed from ${learnClass.name} and its class chat.`
                : ""
            }
            confirmLabel="Remove"
            pending={removeMember.isPending}
            onConfirm={() => void handleRemoveMember()}
          />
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
