// src/components/layouts/pages/learn/ClassJoinView.tsx
//
// /learn/classes/join/[token]: preview a class from a join link, then join right away
// or send a join request if the owner requires approval.
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { CheckCircle2, Clock, GraduationCap, Link2Off, Loader2, Users } from "lucide-react";

import { getErrorMessage } from "@/lib/api/client";
import { useClassJoinPreview, useJoinClassByToken } from "@/lib/features/learn/learnClassesQueries";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export default function ClassJoinView({ token }: { token: string }) {
  const router = useRouter();
  const { data, isLoading, isError, error } = useClassJoinPreview(token);
  const joinClass = useJoinClassByToken();

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center bg-muted text-muted-foreground">
          <Link2Off className="h-6 w-6" />
        </span>
        <h1 className="text-xl font-bold">This invite link doesn&apos;t work</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {getErrorMessage(error, "The owner may have turned the link off or replaced it.")}
        </p>
        <Button asChild variant="outline" className="font-bold">
          <Link href="/learn/classes">Go to classes</Link>
        </Button>
      </div>
    );
  }

  const preview = data.data.preview;

  const handleJoin = async () => {
    try {
      const res = await joinClass.mutateAsync(token);
      if (res.data.status === "joined" || res.data.status === "already_member") {
        toast.success(
          res.data.status === "joined" ? `You joined ${preview.name}.` : `You're already in ${preview.name}.`,
        );
        router.push(`/learn/classes/${res.data.class.id}`);
      } else {
        toast.success("Join request sent. The class owner will review it.");
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "We couldn't join that class."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4 md:p-8">
      <Card className="w-full max-w-md space-y-5 border bg-card p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center bg-primary/15 text-primary">
            <GraduationCap className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wider text-primary">Class invite</p>
            <h1 className="mt-0.5 break-words text-2xl font-bold leading-tight">{preview.name}</h1>
          </div>
        </div>

        {preview.description && <p className="text-sm text-muted-foreground">{preview.description}</p>}

        <div className="flex items-center justify-between gap-3 border-y py-3 text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar className="h-7 w-7 border">
              <AvatarImage src={preview.owner.profileImage || undefined} />
              <AvatarFallback className="bg-muted text-[10px] font-bold">
                {preview.owner.username.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <span className="truncate text-muted-foreground">
              By <span className="font-semibold text-foreground">{preview.owner.displayName}</span>
            </span>
          </div>
          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            {preview.memberCount} {preview.memberCount === 1 ? "member" : "members"}
          </span>
        </div>

        {preview.alreadyMember ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-primary">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              You&apos;re already a member of this class.
            </p>
            <Button asChild className="w-full font-bold">
              <Link href={`/learn/classes/${preview.id}`}>Open class</Link>
            </Button>
          </div>
        ) : preview.pendingStatus === "request" ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Clock className="h-4 w-4 shrink-0 text-primary" />
              Request sent. Waiting for the owner to approve you.
            </p>
            <Button asChild variant="outline" className="w-full font-bold">
              <Link href="/learn/classes">Back to classes</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {preview.requiresApproval && preview.pendingStatus !== "invite" && (
              <p className="text-xs text-muted-foreground">
                The owner approves new members before they enter the class and its chat.
              </p>
            )}
            <Button onClick={() => void handleJoin()} disabled={joinClass.isPending} className="w-full font-bold">
              {joinClass.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {preview.requiresApproval && preview.pendingStatus !== "invite" ? "Request to join" : "Join class"}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
