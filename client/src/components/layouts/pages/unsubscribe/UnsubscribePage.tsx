// src/components/layouts/pages/unsubscribe/UnsubscribePage.tsx
//
// The page behind the "Unsubscribe" link in every topic email. No login: the signed
// token in the link says who and which email. Opening the page changes nothing (mail
// apps' link scanners open links); only the button unsubscribes.
"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

import { Page, PageHeader } from "@/components/shared/Page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getErrorMessage } from "@/lib/api/client";
import {
  UNSUBSCRIBE_TOPIC_LABELS,
  useUnsubscribe,
  useUnsubscribeInfo,
} from "@/lib/features/email/emailQueries";

export default function UnsubscribePage() {
  const token = useSearchParams().get("token") ?? "";
  const info = useUnsubscribeInfo(token);
  const unsubscribe = useUnsubscribe();

  let body: React.ReactNode;
  if (token === "") {
    body = <p className="text-sm text-muted-foreground">This unsubscribe link is missing its code. Please use the link from the email.</p>;
  } else if (info.isPending) {
    body = <Skeleton className="h-24 w-full" />;
  } else if (info.isError || !info.data) {
    body = (
      <p className="text-sm text-muted-foreground">
        {getErrorMessage(info.error, "This unsubscribe link is not valid.")} You can also change every email in your{" "}
        <Link href="/settings" className="underline text-primary">settings</Link>.
      </p>
    );
  } else {
    const label = UNSUBSCRIBE_TOPIC_LABELS[info.data.topic];
    body = info.data.subscribed ? (
      <div className="space-y-4">
        <p>
          Stop sending <strong>{label}</strong> to <strong>{info.data.email}</strong>?
        </p>
        <Button onClick={() => unsubscribe.mutate(token)} disabled={unsubscribe.isPending}>
          {unsubscribe.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Unsubscribe
        </Button>
        {unsubscribe.isError && (
          <p className="text-sm text-destructive">
            {getErrorMessage(unsubscribe.error, "We couldn't unsubscribe you. Please try again.")}
          </p>
        )}
      </div>
    ) : (
      <div className="space-y-2">
        <p>
          Done. <strong>{info.data.email}</strong> won&apos;t get {label} anymore.
        </p>
        <p className="text-sm text-muted-foreground">
          Changed your mind? Turn it back on in your{" "}
          <Link href="/settings" className="underline text-primary">email settings</Link>.
        </p>
      </div>
    );
  }

  return (
    <Page width="narrow">
      <PageHeader title="Unsubscribe" description="Choose which emails you get from Far Farm Land." />
      <Card className="border bg-card">
        <CardContent className="p-6">{body}</CardContent>
      </Card>
    </Page>
  );
}
