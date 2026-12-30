// src/components/layouts/pages/learn/ClassJoinView.tsx
//
// /learn/classes/join/[token]: preview a class from a join link, then join right away
// or send a join request if the owner requires approval.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";

import { getErrorMessage, isApiError } from "@/lib/api/client";
import { useClassJoinPreview, useJoinClassByToken } from "@/lib/features/learn/learnClassesQueries";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LearnInlineError } from "./LearnInlineError";

export default function ClassJoinView({ token }: { token: string }) {
  const router = useRouter();
  const { data, isLoading, isError, error } = useClassJoinPreview(token);
  const joinClass = useJoinClassByToken();
  const [joinError, setJoinError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !data) {
    const isUnavailable = !error || (isApiError(error) && error.status === 404);
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="flex w-full max-w-md flex-col items-start gap-3 border bg-card p-6 text-left">
          <h1 className="text-xl font-bold">
            {isUnavailable ? "This class or invite link is no longer available" : "We couldn\u2019t open this invite link"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isUnavailable
              ? "The class may have been deleted, or the owner turned off or replaced this invite link."
              : getErrorMessage(error, "Please try again in a moment.")}
          </p>
          <Button asChild variant="outline" className="font-bold">
            <Link href="/learn/classes">Go to classes</Link>
          </Button>
        </div>
      </div>
    );
  }

  const preview = data.data.preview;

  const handleJoin = async () => {
    setJoinError(null);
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
      setJoinError(getErrorMessage(err, "We couldn't join that class."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4 md:p-8">
      <Card className="w-full max-w-md space-y-5 border bg-card p-6 text-left">
        <div>
          <p className="text-xs font-semibold text-primary">Class invite</p>
          <h1 className="mt-0.5 break-words text-2xl font-bold leading-tight">{preview.name}</h1>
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
          <span className="shrink-0 text-xs font-medium text-muted-foreground">
            {preview.memberCount} {preview.memberCount === 1 ? "member" : "members"}
          </span>
        </div>

        {preview.isBanned ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-destructive">
              You were banned from this class and can&apos;t join it.
            </p>
            <Button asChild variant="outline" className="w-full font-bold">
              <Link href="/learn/classes">Back to classes</Link>
            </Button>
          </div>
        ) : preview.alreadyMember ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-primary">
              You&apos;re already a member of this class.
            </p>
            <Button asChild className="w-full font-bold">
              <Link href={`/learn/classes/${preview.id}`}>Open class</Link>
            </Button>
          </div>
        ) : preview.pendingStatus === "request" ? (
          <div className="space-y-3">
            <p className="text-sm font-medium text-muted-foreground">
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
            <LearnInlineError message={joinError} onDismiss={() => setJoinError(null)} />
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
