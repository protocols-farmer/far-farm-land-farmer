// src/components/layouts/pages/learn/LearnClasses.tsx
//
// /learn/classes: your classes (ones you own and ones you joined), plus pending
// incoming invites and outgoing join requests.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  Check,
  Clock,
  FileText,
  GraduationCap,
  Loader2,
  MessageSquare,
  Plus,
  Users,
  X,
} from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useUnread } from "@/lib/features/chat/chatQueries";
import { isMuted } from "@/lib/features/chat/chatUnread";
import { UnreadCount, UnreadDot } from "@/components/layouts/pages/chat/ChatUnreadBadge";
import {
  useAcceptClassInvite,
  useClasses,
  useClassInvites,
  useDeclineClassInvite,
} from "@/lib/features/learn/learnClassesQueries";
import type { LearnClass } from "@/lib/features/learn/learnTypes";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { FlourishOrnate } from "@/components/shared/flourishes";
import { ClassFormDialog } from "./ClassDialogs";

function ClassCard({ learnClass }: { learnClass: LearnClass }) {
  const { data: unread } = useUnread(true);
  const unreadRow = unread?.data?.find((r) => r.roomId === learnClass.chatRoomId);
  const muted = isMuted(unreadRow?.mutedUntil);
  const mentions = unreadRow && !muted ? unreadRow.mentionCount : 0;
  const hasNew = !!unreadRow && unreadRow.unreadCount > 0;

  return (
    <Card className="group relative flex flex-col gap-3 border bg-card p-5 transition-colors hover:border-primary/60">
      <div className="pointer-events-none opacity-0 transition-opacity group-hover:opacity-100">
        <FlourishOrnate className="-top-2 -left-2 -rotate-90 z-20" />
        <FlourishOrnate className="-top-2 -right-2 rotate-0 z-20" />
        <FlourishOrnate className="-bottom-2 -right-2 rotate-90 z-20" />
        <FlourishOrnate className="-bottom-2 -left-2 rotate-180 z-20" />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold">
          <span
            className={
              learnClass.role === "owner"
                ? "bg-primary/15 px-2 py-0.5 text-primary"
                : "bg-muted px-2 py-0.5 text-muted-foreground"
            }
          >
            {learnClass.role === "owner" ? "Owner" : "Member"}
          </span>
          {learnClass.role === "owner" && learnClass.pendingRequestCount > 0 && (
            <span className="bg-primary px-2 py-0.5 text-primary-foreground">
              {learnClass.pendingRequestCount} {learnClass.pendingRequestCount === 1 ? "request" : "requests"}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {mentions > 0 ? <UnreadCount count={mentions} label={`${mentions} for you`} /> : hasNew && <UnreadDot />}
        </span>
      </div>

      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary/15 text-primary">
          <GraduationCap className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <Link
            href={`/learn/classes/${learnClass.id}`}
            className="line-clamp-2 break-words text-lg font-semibold leading-snug hover:text-primary hover:underline"
          >
            <span className="absolute inset-0" aria-hidden />
            {learnClass.name}
          </Link>
          {learnClass.role === "participant" && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              By {learnClass.owner.displayName} (@{learnClass.owner.username})
            </p>
          )}
        </div>
      </div>

      <p
        className={
          learnClass.description
            ? "line-clamp-2 min-h-10 text-sm leading-5 text-muted-foreground"
            : "line-clamp-2 min-h-10 text-sm italic leading-5 text-muted-foreground/60"
        }
      >
        {learnClass.description || "No description yet."}
      </p>

      <div className="mt-auto flex items-center justify-between gap-2 pt-2">
        <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
          <span className="flex items-center gap-1">
            <Users className="h-3.5 w-3.5" />
            {learnClass.memberCount}
          </span>
          <span className="flex items-center gap-1">
            <FileText className="h-3.5 w-3.5" />
            {learnClass.documentCount}
          </span>
        </div>
        <div className="relative z-10 flex items-center gap-1.5">
          <Button asChild size="sm" variant="outline" className="h-8 font-bold">
            <Link href={`/chat/pub/${learnClass.chatRoomId}`}>
              <MessageSquare className="mr-1.5 h-3.5 w-3.5" />
              Chat
            </Link>
          </Button>
          <Button asChild size="sm" variant="secondary" className="h-8 font-bold">
            <Link href={`/learn/classes/${learnClass.id}`}>Open</Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default function LearnClasses() {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [actingInviteId, setActingInviteId] = useState<string | null>(null);

  const { data: classesData, isLoading: classesLoading, isError, refetch } = useClasses();
  const { data: invitesData } = useClassInvites();
  const acceptInvite = useAcceptClassInvite();
  const declineInvite = useDeclineClassInvite();

  const classes = classesData?.data.classes ?? [];
  const invites = invitesData?.data.invites ?? [];
  const requests = invitesData?.data.requests ?? [];

  const handleAccept = async (inviteId: string) => {
    setActingInviteId(inviteId);
    try {
      const res = await acceptInvite.mutateAsync(inviteId);
      toast.success(`You joined ${res.data.class.name}.`);
      router.push(`/learn/classes/${res.data.class.id}`);
    } catch (error) {
      toast.error(getErrorMessage(error, "We couldn't accept that invite."));
    } finally {
      setActingInviteId(null);
    }
  };

  const handleDecline = async (inviteId: string) => {
    setActingInviteId(inviteId);
    try {
      await declineInvite.mutateAsync(inviteId);
      toast.success("Invite declined.");
    } catch (error) {
      toast.error(getErrorMessage(error, "We couldn't decline that invite."));
    } finally {
      setActingInviteId(null);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-6xl space-y-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-3xl font-bold leading-tight md:text-4xl">Classes</h1>
            <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
              Start a class with a shared shelf and private chat room, or join one by invite.
            </p>
          </div>
          <Button onClick={() => setCreateOpen(true)} className="shrink-0 font-bold">
            <Plus className="mr-2 h-4 w-4" />
            New class
          </Button>
        </header>

        {/* Pending incoming invites */}
        {invites.length > 0 && (
          <section className="space-y-3" aria-label="Class invites">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Invites ({invites.length})
            </h2>
            <div className="space-y-2">
              {invites.map((invite) => {
                const busy = actingInviteId === invite.id;
                return (
                  <Card
                    key={invite.id}
                    className="flex flex-col gap-3 border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Avatar className="h-10 w-10 shrink-0 border">
                        <AvatarImage src={invite.owner.profileImage || undefined} />
                        <AvatarFallback className="bg-muted text-xs font-bold">
                          {invite.owner.username.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{invite.className}</p>
                        <p className="text-xs text-muted-foreground">
                          Invited by <span className="font-medium text-foreground">{invite.owner.displayName}</span> (@
                          {invite.owner.username}) · {invite.memberCount}{" "}
                          {invite.memberCount === 1 ? "member" : "members"}
                        </p>
                        {invite.classDescription && (
                          <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{invite.classDescription}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleDecline(invite.id)}
                        className="font-bold"
                      >
                        <X className="mr-1.5 h-3.5 w-3.5" />
                        Decline
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleAccept(invite.id)}
                        className="font-bold"
                      >
                        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1.5 h-3.5 w-3.5" />}
                        Accept
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        )}

        {/* Pending outgoing join requests */}
        {requests.length > 0 && (
          <section className="space-y-3" aria-label="Pending join requests">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Waiting for approval ({requests.length})
            </h2>
            <div className="space-y-2">
              {requests.map((reqItem) => (
                <Card key={reqItem.id} className="flex items-center justify-between gap-3 border bg-card p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{reqItem.className}</p>
                    <p className="text-xs text-muted-foreground">
                      Owner: {reqItem.owner.displayName} (@{reqItem.owner.username})
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    Pending
                  </span>
                </Card>
              ))}
            </div>
          </section>
        )}

        {/* Classes list */}
        <section className="space-y-3" aria-label="Your classes">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Your classes ({classes.length})
            </h2>
          </div>

          {classesLoading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="space-y-3 border bg-card p-5">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ))}
            </div>
          ) : isError ? (
            <div className="flex flex-col items-center justify-center border border-dashed bg-muted/20 p-12 text-center">
              <p className="font-bold">We couldn&apos;t load your classes</p>
              <Button variant="outline" size="sm" onClick={() => void refetch()} className="mt-4 font-bold">
                Retry
              </Button>
            </div>
          ) : classes.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 border border-dashed bg-muted/15 p-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center bg-primary/15 text-primary">
                <GraduationCap className="h-6 w-6" />
              </span>
              <div className="space-y-1">
                <h3 className="text-lg font-bold">No classes yet</h3>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Create a class to share study materials and chat with your group, or open a join link someone shared with you.
                </p>
              </div>
              <Button onClick={() => setCreateOpen(true)} className="mt-2 font-bold">
                <Plus className="mr-2 h-4 w-4" />
                Create your first class
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {classes.map((cls) => (
                <ClassCard key={cls.id} learnClass={cls} />
              ))}
            </div>
          )}
        </section>
      </div>

      <ClassFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        learnClass={null}
        onSaved={(created) => router.push(`/learn/classes/${created.id}`)}
      />
    </div>
  );
}
