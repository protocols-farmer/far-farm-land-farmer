// src/components/layouts/pages/settings/ActiveSessions.tsx
"use client";

import React from "react";
import toast from "react-hot-toast";
import { Loader2, Monitor, Smartphone } from "lucide-react";
import { useRevokeSession, useSessions } from "@/lib/features/auth/authQueries";
import type { SessionInfo } from "@/lib/features/auth/authTypes";
import { getErrorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// A short, readable device name from the User-Agent ("Chrome on Windows"). Only for
// display, never for security decisions: any client can send any User-Agent.
// Order matters: Edge and Opera also say "Chrome", Chrome also says "Safari".
const describeDevice = (userAgent: string | null): { label: string; mobile: boolean } => {
  if (!userAgent) return { label: "Unknown device", mobile: false };

  let browser = "Browser";
  if (/Edg\//.test(userAgent)) browser = "Edge";
  else if (/OPR\/|Opera/.test(userAgent)) browser = "Opera";
  else if (/Firefox\/|FxiOS\//.test(userAgent)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(userAgent)) browser = "Chrome";
  else if (/Safari\//.test(userAgent)) browser = "Safari";

  let os = "";
  if (/iPhone|iPad|iPod/.test(userAgent)) os = "iOS";
  else if (/Android/.test(userAgent)) os = "Android";
  else if (/Windows/.test(userAgent)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(userAgent)) os = "macOS";
  else if (/CrOS/.test(userAgent)) os = "ChromeOS";
  else if (/Linux/.test(userAgent)) os = "Linux";

  const mobile = /Mobi|Android|iPhone|iPad|iPod/.test(userAgent);
  return { label: os ? `${browser} on ${os}` : browser, mobile };
};

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export default function ActiveSessions() {
  const sessions = useSessions(true);
  const revokeSession = useRevokeSession();

  const onRevoke = (session: SessionInfo) => {
    revokeSession.mutate(session.id, {
      onSuccess: () => toast.success("That device was logged out."),
      onError: (err) =>
        toast.error(getErrorMessage(err, "We couldn't end that session. Please try again.")),
    });
  };

  return (
    <Card className="border bg-card">
      <CardHeader>
        <CardTitle className="text-xl font-bold">Active sessions</CardTitle>
        <CardDescription>
          Devices logged in to your account. Log out any you don&apos;t recognise, then
          change your password.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 border p-3">
        {sessions.isPending ? (
          [1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)
        ) : sessions.isError ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border p-4 bg-background/50">
            <p className="text-sm text-muted-foreground">
              {getErrorMessage(sessions.error, "We couldn't load your sessions.")}
            </p>
            <Button variant="outline" onClick={() => sessions.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          sessions.data.map((session) => {
            const device = describeDevice(session.userAgent);
            const pendingThis =
              revokeSession.isPending && revokeSession.variables === session.id;
            return (
              <div
                key={session.id}
                data-testid="session-row"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border p-4 shadow-sm bg-background/50"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {device.mobile ? (
                    <Smartphone className="h-5 w-5 mt-0.5 shrink-0" />
                  ) : (
                    <Monitor className="h-5 w-5 mt-0.5 shrink-0" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-medium flex items-center gap-2 flex-wrap">
                      {device.label}
                      {session.current && <Badge variant="secondary">This device</Badge>}
                    </p>
                    <p className="text-sm text-muted-foreground break-all">
                      {session.ip ?? "Unknown network"}, Last active{" "}
                      {dateFormatter.format(new Date(session.lastActiveAt))}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Logged in {dateFormatter.format(new Date(session.startedAt))}
                    </p>
                  </div>
                </div>
                {!session.current && (
                  <Button
                    variant="outline"
                    className="w-full sm:w-auto"
                    disabled={revokeSession.isPending}
                    onClick={() => onRevoke(session)}
                  >
                    {pendingThis && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Log out
                  </Button>
                )}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
