// src/components/layouts/pages/appeals/AppealsPage.tsx
//
// Appeal a suspension or ban. A suspended or banned member can't log in, so the login
// gives a one-time code (kept in this tab, see appealQueries). With it this page shows
// the suspension or ban, the appeal if one was sent (and the team's answer), or the
// form to send the one appeal (POST /appeals). Without a valid code: log in again.
"use client";

import React, { useSyncExternalStore, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { Loader2 } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import EmptyState from "@/components/shared/EmptyState";
import FieldCounter from "@/components/shared/FieldCounter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getErrorMessage, isApiError } from "@/lib/api/client";
import {
  APPEAL_LIMITS as L,
  forgetAppealToken,
  readAppealToken,
  useAppealStatus,
  useSubmitAppeal,
  type AppealStatusView,
} from "@/lib/features/appeals/appealQueries";

const formatWhen = (iso: string) => format(new Date(iso), "d MMMM yyyy, HH:mm");

// The code is read once on the client; the server render has none (null).
const subscribeNothing = () => () => {};

const STATUS_WORDS: Record<NonNullable<AppealStatusView["appeal"]>["status"], string> = {
  pending: "Waiting for a decision",
  approved: "Approved",
  rejected: "Turned down",
  closed: "Closed",
};

export default function AppealsPage() {
  const token = useSyncExternalStore(subscribeNothing, readAppealToken, () => null);
  const status = useAppealStatus(token);

  const logInAgain = (
    <Button asChild>
      <Link href="/login">Log in again</Link>
    </Button>
  );

  let body: React.ReactNode;
  if (token === null) {
    body = (
      <EmptyState
        title="Log in to appeal"
        description="If your account is suspended or banned, log in: we'll show you the reason and how to appeal."
        action={logInAgain}
      />
    );
  } else if (status.isLoading) {
    body = <Skeleton className="h-64 w-full" />;
  } else if (status.isError || !status.data) {
    const expired = isApiError(status.error) && status.error.code === "APPEAL_TOKEN_INVALID";
    body = (
      <EmptyState
        title={expired ? "This link has expired" : "We couldn't load your appeal"}
        description={
          expired ? "For your security it only works for 30 minutes. Please log in again." : getErrorMessage(status.error)
        }
        action={
          expired ? (
            logInAgain
          ) : (
            <Button variant="outline" onClick={() => status.refetch()}>
              Try again
            </Button>
          )
        }
      />
    );
  } else if (!status.data.sanctioned || !status.data.sanction) {
    body = (
      <EmptyState
        title="Your account isn't suspended or banned"
        description="You can log in normally."
        action={logInAgain}
      />
    );
  } else {
    body = <AppealView token={token} view={status.data} />;
  }

  return (
    <Page width="narrow">
      <PageHeader title="Appeal" description="Ask the team to look again at a suspension or ban." />
      {body}
    </Page>
  );
}

function AppealView({ token, view }: { token: string; view: AppealStatusView }) {
  const sanction = view.sanction!;
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {sanction.kind === "ban"
              ? "Your account is banned"
              : `Your account is suspended until ${sanction.endsAt ? formatWhen(sanction.endsAt) : "further notice"}`}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="border-l-2 pl-3">{sanction.reason}</p>
          <p className="text-muted-foreground">Since {formatWhen(sanction.createdAt)}.</p>
        </CardContent>
      </Card>

      {view.appeal ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              Your appeal
              <Badge variant={view.appeal.status === "approved" ? "default" : "outline"}>
                {STATUS_WORDS[view.appeal.status]}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="whitespace-pre-line">{view.appeal.message}</p>
            <p className="text-muted-foreground">Sent {formatWhen(view.appeal.createdAt)}.</p>
            {view.appeal.status === "pending" && (
              <p className="text-muted-foreground">The team will email you their decision.</p>
            )}
            {view.appeal.decisionNote && (
              <div className="border-l-2 border-primary pl-3">
                <p className="font-semibold">The team&apos;s answer</p>
                <p className="whitespace-pre-line">{view.appeal.decisionNote}</p>
              </div>
            )}
            {view.appeal.status === "approved" && (
              <Button asChild>
                <Link href="/login">Log in</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : view.canAppeal ? (
        <AppealForm token={token} />
      ) : null}
    </>
  );
}

function AppealForm({ token }: { token: string }) {
  const submit = useSubmitAppeal();
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (message.trim().length < L.messageMin) {
      setError(`Please write at least ${L.messageMin} characters.`);
      return;
    }
    try {
      await submit.mutateAsync({ token, message });
      // The code is used up now; the answer stays on screen.
      forgetAppealToken();
      toast.success("Appeal sent. We'll email you the decision.");
    } catch (err) {
      setError(
        isApiError(err) ? (err.fields.message?.[0] ?? err.message) : getErrorMessage(err, "We couldn't send your appeal."),
      );
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Send an appeal</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={send} className="space-y-4" noValidate>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="appeal-message">Why should the decision change?</Label>
              <FieldCounter count={message.length} max={L.messageMax} />
            </div>
            <Textarea
              id="appeal-message"
              value={message}
              maxLength={L.messageMax}
              onChange={(event) => setMessage(event.target.value)}
              rows={6}
              placeholder="Explain what happened. You can send one appeal for this decision."
            />
          </div>
          {error && <p className="text-sm font-medium text-destructive">{error}</p>}
          <Button type="submit" disabled={submit.isPending} className="w-full font-bold">
            {submit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send appeal
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
